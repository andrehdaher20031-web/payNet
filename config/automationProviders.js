const providers = {
    inet: {
        enabled: true,
        provider: "inet",
        aliases: ["inet", "اينت", "آينت", "إنِت", "إينت"],
    },
};

const normalizeCompany = (value) => {
    return String(value || "")
        .trim()
        .toLowerCase();
};

const getAutomationProvider = (company) => {
    if (process.env.AUTOMATION_ENABLED !== "true") {
        return null;
    }

    const key = normalizeCompany(company);

    const config = Object.values(providers).find(
        (provider) =>
            provider.enabled &&
            provider.aliases.some(
                (alias) => normalizeCompany(alias) === key
            )
    );

    return config || null;
};

module.exports = {
    getAutomationProvider,
};