const { randomUUID } = require("node:crypto");

const Payment = require("../models/Payment");

const {
    getEnabledAutomationProviders,
    getAccountingProviders,
} = require("../config/automationProviders");

const {
    sendAutomaticPayment,
} = require("../services/automationService");

const {
    getCompanyByName,
    decreaseCompanyBalance,
} = require("../services/companyBalanceService");

const { cache } = require("../services/cache.service");

const {
    publishPendingPayments,
} = require("../services/pendingPaymentsEvents.service");

let started = false;

// ==========================================
// 1. Update cache and Socket.io
// ==========================================

const notifyPayments = async (io) => {

    await cache.delByPrefix("payments:");
    await cache.delByPrefix("report:");
    await cache.delByPrefix("balance:");

    if (!io) return;

    const pendingPayments = await Payment.find({
        status: {
            $in: ["جاري التسديد", "بدء التسديد"],
        },

        automationStatus: {
            $in: [null, "not_requested", "manual_required"],
        },

        $nor: [
            {
                "extra.provider": "prowave",
                "extra.operation_type": "direct_topup",
            },
            {
                "extra.provider": "prowave",
                "extra.prowave_operation_type": "direct_topup",
            },
        ],
    })
        .select(
            "landline company speed email amount " +
            "calculatedAmount paymentType status note " +
            "extra createdAt updatedAt user paymentMode " +
            "automationStatus automationReason"
        )
        .sort({ createdAt: -1 })
        .limit(500)
        .lean();

    await publishPendingPayments(io, pendingPayments);
};

// ==========================================
// 2. Process company balance deduction
// ==========================================

const processNextCompanyBalance = async () => {

    if (process.env.COMPANY_BALANCE_ENABLED !== "true") {
        return;
    }

    if (!process.env.COMPANY_API_URL) {
        console.error(
            "[Company Balance] Missing API URL"
        );

        return;
    }

    // Get configured accounting providers

    const accountingProviders = getAccountingProviders();

    const providerKeys = accountingProviders.map(
        (config) => config.provider
    );

    if (!providerKeys.length) return;

    // Atomically claim pending balance deduction

    const payment = await Payment.findOneAndUpdate(
        {
            status: "تم التسديد",
            paymentMode: "automatic",

            automationProvider: {
                $in: providerKeys,
            },

            automationStatus: "completed",
            companyBalanceStatus: "pending",
        },
        {
            $set: {
                companyBalanceStatus: "processing",
                companyBalanceReason: null,
            },
        },
        {
            new: true,
            sort: { createdAt: 1, _id: 1 },
            runValidators: true,
        }
    );

    if (!payment) return;

    const orderId = payment._id.toString();

    let deductionRequested = false;

    console.log("[Company Balance] Processing:", {
        orderId,
        provider: payment.automationProvider,
        amount: payment.amount,
    });

    try {

        // ======================================
        // Get provider configuration
        // ======================================

        const config = accountingProviders.find(
            (item) =>
                item.provider === payment.automationProvider
        );

        if (!config) {
            throw new Error(
                "Accounting provider not configured"
            );
        }

        // ======================================
        // Get company information
        // ======================================

        const companyData = await getCompanyByName(
            config.accounting.companyName
        );

        if (!companyData?.id || !companyData?.name) {
            throw new Error("Company not found");
        }

        // ======================================
        // Decrease company balance
        // ======================================

        deductionRequested = true;

        const result = await decreaseCompanyBalance({
            orderId,

            amount: payment.amount,

            reason: "تسديد آلي - PayNet",

            company: companyData.name,

            number: payment.landline,

            companyId: companyData.id,

            port: config.accounting.port,
        });

        // ======================================
        // Verify deduction
        // ======================================

        if (result?.success !== true) {
            throw new Error(
                "Company balance deduction not verified"
            );
        }

        // ======================================
        // Save successful deduction
        // ======================================

        const saved = await Payment.updateOne(
            {
                _id: payment._id,
                companyBalanceStatus: "processing",
            },
            {
                $set: {
                    companyBalanceStatus: "completed",
                    companyBalanceReason: null,
                    companyBalanceCompletedAt: new Date(),
                },
            },
            {
                runValidators: true,
            }
        );

        if (saved.modifiedCount !== 1) {
            throw new Error(
                "Company balance status not saved"
            );
        }

        console.log("[Company Balance] Completed:", {
            orderId,
            provider: payment.automationProvider,
            company: companyData.name,
            amount: payment.amount,
        });

    } catch (error) {

        // Never retry unverified financial deductions

        await Payment.updateOne(
            {
                _id: payment._id,
                companyBalanceStatus: "processing",
            },
            {
                $set: {
                    companyBalanceStatus:
                        "verification_required",

                    companyBalanceReason:
                        deductionRequested
                            ? "DEDUCTION_NOT_VERIFIED"
                            : "ACCOUNTING_LOOKUP_FAILED",
                },
            },
            {
                runValidators: true,
            }
        );

        console.error("[Company Balance] Failed:", {
            orderId,
            provider: payment.automationProvider,
            errorName: error.name,
            deductionRequested,
        });
    }
};

// ==========================================
// 3. Process one automatic payment
// ==========================================

const processNextPayment = async (io) => {

    // Get all enabled automation providers

    const enabledProviders =
        getEnabledAutomationProviders();

    if (!enabledProviders.length) return;

    const claimId = randomUUID();

    // Atomically claim pending payment

    const payment = await Payment.findOneAndUpdate(
        {
            paymentMode: "automatic",

            automationProvider: {
                $in: enabledProviders,
            },

            automationStatus: "pending",

            status: "قيد التنفيذ",
        },
        {
            $set: {
                automationStatus: "processing",
                automationClaimId: claimId,
                automationStartedAt: new Date(),
            },
        },
        {
            new: true,
            sort: { createdAt: 1, _id: 1 },
            runValidators: true,
        }
    );

    if (!payment) return;

    const orderId = payment._id.toString();

    console.log("[Payment Worker] Processing:", {
        orderId,
        provider: payment.automationProvider,
        amount: payment.amount,
    });

    let update;

    try {

        // ======================================
        // Send payment to Automation
        // ======================================

        const result = await sendAutomaticPayment({
            orderId,

            provider: payment.automationProvider,

            phone: payment.landline,

            amount: payment.amount,
        });

        // ======================================
        // Successful automatic payment
        // ======================================

        if (result.status === "completed") {

            update = {
                status: "تم التسديد",

                paymentMode: "automatic",

                automationStatus: "completed",

                automationReason: null,

                receiptNumber: result.receiptNumber,

                recordNumber: result.recordNumber,

                automationCompletedAt: new Date(),

                // Schedule accounting deduction

                companyBalanceStatus: "pending",

                companyBalanceReason: null,
            };
        }

        // ======================================
        // Transfer to manual payment
        // ======================================

        else if (result.status === "manual_required") {

            update = {
                status: "جاري التسديد",

                paymentMode: "manual",

                automationStatus: "manual_required",

                automationReason: result.reason,

                companyBalanceStatus: "not_requested",
            };
        }

        // ======================================
        // Unknown payment result
        // ======================================

        else {

            update = {
                status: "قيد التنفيذ",

                paymentMode: "automatic",

                automationStatus: "verification_required",

                automationReason:
                    result.reason || "UNKNOWN_RESULT",
            };
        }

    } catch (error) {

        console.error("[Payment Worker] Failed:", {
            orderId,
            errorName: error.name,
        });

        update = {
            status: "قيد التنفيذ",

            automationStatus: "verification_required",

            automationReason: "WORKER_ERROR",
        };
    }

    // ==========================================
    // Save final result in MongoDB
    // ==========================================

    const updated = await Payment.findOneAndUpdate(
        {
            _id: payment._id,

            automationClaimId: claimId,

            automationStatus: "processing",

            status: "قيد التنفيذ",
        },
        {
            $set: update,
        },
        {
            new: true,

            runValidators: true,
        }
    );

    if (!updated) {

        console.error(
            "[Payment Worker] Order state changed:",
            orderId
        );

        return;
    }

    console.log("[Payment Worker] Result:", {
        orderId,
        status: updated.status,
        automationStatus: updated.automationStatus,
        companyBalanceStatus: updated.companyBalanceStatus,
        reason: updated.automationReason,
    });

    // ==========================================
    // Notify admin
    // ==========================================

    try {

        await notifyPayments(io);

    } catch {

        console.error(
            "[Payment Worker] Notification failed"
        );
    }
};

// ==========================================
// 4. Start worker
// ==========================================

const startPaymentWorker = (io) => {

    if (started) return;

    if (
        process.env.AUTOMATION_ENABLED !== "true" ||
        process.env.AUTOMATION_WORKER_ENABLED !== "true"
    ) {
        console.log("[Payment Worker] Disabled");

        return;
    }

    if (
        !process.env.AUTOMATION_API_URL ||
        !process.env.AUTOMATION_API_KEY
    ) {
        console.error(
            "[Payment Worker] Missing Automation configuration"
        );

        return;
    }

    started = true;

    const interval = 3000;

    console.log("[Payment Worker] Started");

    console.log(
        "[Payment Worker] Enabled providers:",
        getEnabledAutomationProviders()
    );

    const run = async () => {

        try {

            // Process automatic payments

            try {

                await processNextPayment(io);

            } catch (error) {

                console.error("[Payment Worker] Error:", {
                    name: error.name,
                });
            }

            // Process company balance deduction

            try {

                await processNextCompanyBalance();

            } catch (error) {

                console.error("[Company Balance] Error:", {
                    name: error.name,
                });
            }

        } finally {

            setTimeout(run, interval);
        }
    };

    run();
};

module.exports = {
    startPaymentWorker,
};