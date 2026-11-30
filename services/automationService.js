const axios = require("axios");

const sendAutomaticPayment = async ({
    orderId,
    provider,
    phone,
    amount,
}) => {
    try {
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
                    "x-api-key": process.env.AUTOMATION_API_KEY,
                },

                timeout: 900000,
                maxRedirects: 0,
            }
        );
        console.log("[Automation] Response:", {
            orderId: data?.orderId,
            success: data?.success,
            status: data?.status,
            reason: data?.reason,
            amount: data?.amount,
        });

        // Validate order ID
        if (data.orderId !== orderId) {
            throw new Error("Order ID mismatch");
        }

        // Successful payment
        if (data.status === "completed") {
            if (
                data.success !== true ||
                data.amount !== amount
            ) {
                throw new Error("Invalid payment result");
            }

            return data;
        }

        // Failures known to occur before final payment
        const safeManualReasons = [
            "SUBSCRIBER_SEARCH_FAILED",
            "INVALID_PHONE_FORMAT",

            "PHONE_MISMATCH",
            "PREPARATION_NOT_VERIFIED",
            "CONFIRMATION_MISMATCH",
            "FAILED_AT_LOGIN",
            "FAILED_AT_SEARCH",
            "FAILED_AT_PREPARATION",
        ];

        if (
            data.status === "manual_required" &&
            data.success === false &&
            safeManualReasons.includes(data.reason)
        ) {
            return data;
        }

        // Uncertain financial result
        return {
            success: false,
            orderId,
            status: "verification_required",
            reason: /^[A-Z0-9_]{1,80}$/.test(data?.reason || "")
                ? data.reason
                : "AUTOMATION_RESULT_NOT_VERIFIED",
        };

    } catch (error) {
        console.error("[Automation] Request failed:", {
            orderId,
            code: error.code,
            httpStatus: error.response?.status,
        });

        return {
            success: false,
            orderId,
            status: "verification_required",
            reason: "AUTOMATION_CONNECTION_ERROR",
        };
    }
};

module.exports = {
    sendAutomaticPayment,
};
