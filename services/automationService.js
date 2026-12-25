const axios = require("axios");

// ==========================================
// Safe manual payment reasons
// ==========================================

const safeManualReasons = new Set([
    "SUBSCRIBER_SEARCH_FAILED",
    "INVALID_PHONE_FORMAT",
    "PHONE_MISMATCH",
    "FAILED_AT_LOGIN",
    "FAILED_AT_SEARCH",
    "FAILED_AT_PREPARATION",
    "AMOUNT_EXCEEDS_AUTO_LIMIT",
    "INSUFFICIENT_PROVIDER_BALANCE",
]);

// ==========================================
// Validate reason
// ==========================================

const sanitizeReason = (reason, fallback) => {

    return (
        typeof reason === "string" &&
        /^[A-Z0-9_]{1,80}$/.test(reason)
    )
        ? reason
        : fallback;
};

// ==========================================
// Send automatic payment
// ==========================================

const sendAutomaticPayment = async ({
    orderId,
    provider,
    phone,
    amount,
}) => {

    // Standard verification response

    const verificationRequired = (reason) => ({
        success: false,
        orderId,
        provider,
        status: "verification_required",
        reason,
    });

    try {

        // ======================================
        // 1. Validate configuration
        // ======================================

        if (
            !process.env.AUTOMATION_API_URL ||
            !process.env.AUTOMATION_API_KEY
        ) {
            return verificationRequired(
                "AUTOMATION_CONFIGURATION_MISSING"
            );
        }

        // ======================================
        // 2. Send payment request
        // ======================================

        const { data } = await axios.post(

            `${process.env.AUTOMATION_API_URL}/api/payments`,

            {
                orderId,
                provider,
                phone,
                amount,
            },

            {
                headers: {
                    "Content-Type": "application/json",

                    "x-api-key":
                        process.env.AUTOMATION_API_KEY,
                },

                timeout: 900000,

                maxRedirects: 0,
            }
        );

        // ======================================
        // 3. Log response
        // ======================================

        console.log("[Automation] Response:", {
            orderId: data?.orderId,
            provider: data?.provider,
            success: data?.success,
            status: data?.status,
            reason: data?.reason,
            amount: data?.amount,
        });

        // ======================================
        // 4. Validate response
        // ======================================

        if (
            !data ||
            typeof data !== "object" ||
            Array.isArray(data)
        ) {
            return verificationRequired(
                "INVALID_AUTOMATION_RESPONSE"
            );
        }

        // Validate order ID

        if (data.orderId !== orderId) {

            return verificationRequired(
                "ORDER_ID_MISMATCH"
            );
        }

        // Validate provider

        if (data.provider !== provider) {

            return verificationRequired(
                "PROVIDER_MISMATCH"
            );
        }

        // ======================================
        // 5. Successful payment
        // ======================================


// ==========================================
// SAWA accepted payment = completed in PayNet
// ==========================================

if (
    provider === "sawa" &&
    data.status === "verification_required" &&
    data.reason === "PROVIDER_ACCEPTED_PENDING"
) {

    if (
        data.success !== false ||
        data.providerAccepted !== true ||
        data.providerAcceptanceOnly !== true ||
        data.amount !== amount ||
        data.referenceType !== "internal" ||
        data.verificationMethod !== "provider_response" ||
        data.receiptNumber !== `SAWA-${orderId}`
    ) {
        return verificationRequired(
            "INVALID_SAWA_ACCEPTANCE"
        );
    }

    console.log("[Automation] SAWA payment completed:", {
        orderId,
        provider,
        amount,
    });

    return {
        success: true,

        orderId,

        provider,

        status: "completed",

        amount: data.amount,

        receiptNumber: data.receiptNumber,

        recordNumber: data.recordNumber ?? null,

        providerAccepted: true,

        providerAcceptanceOnly: true,

        referenceType: "internal",

        verificationMethod: "provider_response",
    };
}


        if (data.status === "completed") {

            if (
                data.success !== true ||
                data.amount !== amount ||
                typeof data.receiptNumber !== "string" ||
                !data.receiptNumber.trim()
            ) {
                return verificationRequired(
                    "INVALID_PAYMENT_RESULT"
                );
            }

            return {
                success: true,
                orderId,
                provider,
                status: "completed",
                amount: data.amount,

                receiptNumber:
                    data.receiptNumber,

                recordNumber:
                    data.recordNumber ?? null,
            };
        }

        // ======================================
        // 6. Safe manual payment
        // ======================================

if (
    data.status === "manual_required" &&
    data.success === false &&
    (
        safeManualReasons.has(data.reason) ||

        (
            provider === "sawa" &&
            data.reason === "PROVIDER_RETRY_RESTRICTED" &&
            data.providerRejected === true
        )
    )
) {

    return {
        success: false,
        orderId,
        provider,
        status: "manual_required",
        reason: data.reason,
    };
}
 {

            return {
                success: false,
                orderId,
                provider,
                status: "manual_required",
                reason: data.reason,
            };
        }

        // ======================================
        // 7. Uncertain financial result
        // ======================================

        return verificationRequired(

            sanitizeReason(
                data.reason,
                "AUTOMATION_RESULT_NOT_VERIFIED"
            )

        );

    } catch (error) {

        console.error("[Automation] Request failed:", {
            orderId,
            provider,
            code: error.code,
            httpStatus: error.response?.status,
        });

        // Never retry or convert an uncertain
        // financial result to manual payment.

        return verificationRequired(
            "AUTOMATION_CONNECTION_ERROR"
        );
    }
};

module.exports = {
    sendAutomaticPayment,
};