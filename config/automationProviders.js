const providers = {
    inet: {
        enabled: process.env.INET_ENABLED === "true",
        provider: "inet",
        aliases: ["inet", "اينت"],

        accounting: {
            enabled: true,
            companyName: "اينت",
            port: process.env.INET_COMPANY_PORT,
        },
    },

    takamol: {
        enabled: process.env.TAKAMOL_ENABLED === "true",
        provider: "takamol",
        aliases: ["takamol", "تكامل"],

        accounting: {
            enabled:
                process.env.TAKAMOL_ACCOUNTING_ENABLED === "true",

            companyName: "تكامل",
            port: process.env.TAKAMOL_COMPANY_PORT,
        },
    },
    lema: {
        enabled: process.env.LEMA_ENABLED === "true",
        provider: 'lema',
        aliases: ['lema', 'ليما'],
        accounting: {
            enabled: process.env.LEMA_ACCOUNTING_ENABLED === "true",
            companyName: "ليما",
            port: process.env.LEMA_COMPANY_PORT,
        },

    },
    bitakat: {
        enabled: process.env.BITAKAT_ENABLED === "true",
        provider: "bitakat",
        aliases: ["bitakat", "بطاقات"],
        accounting: {
            enabled: process.env.BITAKAT_ACCOUNTING_ENABLED === "true",
            companyName: "بطاقات",
            port: process.env.BITAKAT_COMPANY_PORT,
        },
    },

    mts: {
        enabled: process.env.MTS_ENABLED === "true",
        provider: "mts",
        aliases: ["mts", "متس"],
        accounting: {
            enabled: process.env.MTS_ACCOUNTING_ENABLED === "true",
            companyName: "متس",
            port: process.env.MTS_COMPANY_PORT,
        },
    },

    line: {
        enabled: process.env.LINE_ENABLED === "true",
        provider: "line",
        aliases: ["line", "لاين"],
        accounting: {
            enabled: process.env.LINE_ACCOUNTING_ENABLED === "true",
            companyName: "لاين",
            port: process.env.LINE_COMPANY_PORT,
        },
    },
    scsnet: {
        enabled: process.env.SCSNET_ENABLED === "true",
        provider: "scsnet",
        aliases: ["scsnet", "الجمعية"],
        accounting: {
            enabled: process.env.SCSNET_ACCOUNTING_ENABLED === "true",
            companyName: "الجمعية",
            port: process.env.SCSNET_COMPANY_PORT,
        },
    },
    view: {
        enabled: process.env.VIEW_ENABLED === "true",

        provider: "view",

        aliases: [
            "view",
            "فيو",
        ],

        accounting: {
            enabled:
                process.env.VIEW_ACCOUNTING_ENABLED === "true",

            companyName: "فيو",

            port: process.env.VIEW_COMPANY_PORT,
        },
    },
    sawa: {
        enabled: process.env.SAWA_ENABLED === "true",
        provider: "sawa",
        aliases: ["sawa", "سوا"],
        accounting: {
            enabled: process.env.SAWA_ACCOUNTING_ENABLED === "true",
            companyName: "سوا",
            port: process.env.SAWA_COMPANY_PORT,
        },
    },
    waves: {
        enabled: process.env.WAVES_ENABLED === "true",
        provider: "waves",
        aliases: ["waves", "ويف"],
        accounting: {
            enabled: process.env.WAVES_ACCOUNTING_ENABLED === "true",
            companyName: "ويف",
            port: process.env.WAVES_COMPANY_PORT,
        },
    },


    elcom: {
        enabled: process.env.ELCOM_ENABLED === "true",

        provider: "elcom",

        aliases: [
            "elcom",
            "e-lcom",
            "الكم",
            "الكوم",
            "إلكوم",
        ],

        accounting: {
            enabled:
                process.env.ELCOM_ACCOUNTING_ENABLED === "true",

            companyName: "الكم",

            port: process.env.ELCOM_COMPANY_PORT,
        },
    },

        // ==========================================
    // HIFI
    // ==========================================

    hifi: {
        enabled:
            process.env.HIFI_ENABLED === "true",

        provider: "hifi",

        aliases: [
            "hifi",
            "hi-fi",
            "هاي فاي",
            "هايفاي",
        ],

        accounting: {
            enabled:
                process.env.HIFI_ACCOUNTING_ENABLED === "true",

            companyName: "هاي فاي",

            port: process.env.HIFI_COMPANY_PORT,
        },
    },






};

// ==========================================
// Normalize company name
// ==========================================

const normalizeCompany = (value) => {
    return String(value || "")
        .trim()
        .toLowerCase()
        .replace(/[أإآ]/g, "ا")
        .replace(/[\u064B-\u065F\u0670]/g, "")
        .replace(/\s+/g, "");
};

// ==========================================
// Get automation provider by company name
// ==========================================

const getAutomationProvider = (company) => {
    if (process.env.AUTOMATION_ENABLED !== "true") {
        return null;
    }

    const key = normalizeCompany(company);

    const config = Object.values(providers).find(
        (provider) =>
            provider.enabled &&
            provider.aliases.some(
                (alias) =>
                    normalizeCompany(alias) === key
            )
    );

    return config || null;
};

// ==========================================
// Get enabled automation providers
// ==========================================

const getEnabledAutomationProviders = () => {
    if (process.env.AUTOMATION_ENABLED !== "true") {
        return [];
    }

    return Object.values(providers)
        .filter((config) => config.enabled)
        .map((config) => config.provider);
};

// ==========================================
// Get accounting providers
// ==========================================

const getAccountingProviders = () => {
    return Object.values(providers).filter(
        (config) =>
            config.accounting?.enabled &&
            config.accounting?.companyName &&
            config.accounting?.port
    );
};

module.exports = {
    getAutomationProvider,
    getEnabledAutomationProviders,
    getAccountingProviders,
};