const axios = require("axios");

// ==========================================
// Normalize company name
// ==========================================

const normalizeCompanyName = (name) => {
    return String(name || "")
        .trim()
        .toLowerCase()
        .replace(/[أإآ]/g, "ا")
        .replace(/\s+/g, "");

};

// ==========================================
// Get company information
// ==========================================

const getCompanyByName = async (companyName) => {

    const response = await axios.get(
        `${process.env.COMPANY_API_URL}/api/company`,
        {
            timeout: 15000,
            maxRedirects: 0,
        }
    );

    const companies = Object.values(
        response.data?.companies || {}
    );

    const matches = companies.filter(
        (company) =>
            normalizeCompanyName(company.name) ===
            normalizeCompanyName(companyName)
    );

    if (matches.length !== 1 || !matches[0].id) {
        throw new Error(
            `Cannot identify company: ${companyName}`
        );
    }

    return matches[0];
};

// ==========================================
// Decrease company balance
// ==========================================

const decreaseCompanyBalance = async ({
    orderId,
    amount,
    reason,
    company,
    number,
    companyId,
    port,
}) => {

    const response = await axios.post(
        `${process.env.COMPANY_API_URL}/api/company/decreaseBalance`,
        {
            amount,
            reason,
            company,
            number,
            companyId,
            port,
        },
        {
            timeout: 15000,
            maxRedirects: 0,

            headers: {
                "Content-Type": "application/json",
                "Idempotency-Key": orderId,
            },
        }
    );

    return response.data;
};

module.exports = {
    getCompanyByName,
    decreaseCompanyBalance,
};
