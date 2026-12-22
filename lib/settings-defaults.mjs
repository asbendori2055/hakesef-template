// The settings of the "הגדרות" tab that the nightly alerts read: key -> default, or [min, max, default] for a number.
// The same keys, ranges and defaults as SETTINGS_ in dashboard-api/Api.gs (the Telegram page's settings sheet writes them) and SET_DEF in alerts.mjs.
// setup-sheet.mjs writes these defaults into a new sheet's "הגדרות" tab, so the tab is there from the start with the values the alerts use anyway.
export const SETTINGS_TAB = "הגדרות";
export const SETTINGS_HEAD = ["מפתח", "ערך", "עודכן"];
export const SETTINGS_DEFAULTS = {
  alert_charge_min: [0, 100000, 400], alert_charge_ratio: [1, 20, 2.5], alert_new_merchant_min: [0, 100000, 300], alerts_show_amounts: true,
  alert_on_charge: true, alert_on_double: true, alert_on_target: true, alert_on_monthly: true, alert_on_sync: true, alert_on_standing: true,
  alert_on_planned_missing: true, alert_planned_grace_days: [1, 30, 7], alert_on_planned_change: true, // package 5 (household)
};
// one row per key: [key, default, updated (empty: nobody chose it yet)]
export const settingsRows = () => Object.entries(SETTINGS_DEFAULTS).map(([k, d]) => [k, Array.isArray(d) ? d[2] : d, ""]);

// Features that the dashboard's settings screen can turn on or off (the same tab, one row each). A missing row or an empty value = what
// profile.json says; true / false = the screen's choice, which wins over profile.json (lib/profile.mjs reads them when a script starts).
// Features that need a connection or a secret (oneZeroConnector, moneyMarketFund) are never read from the tab: profile.json only.
export const FEATURE_KEYS = { feature_household: "household", feature_allowance: "allowance", feature_holdings: "holdings", feature_creditOffers: "creditOffers" };
// what the household has (the household cards): true = always show, false = never, empty = when the data has it
export const HOUSEHOLD_KEYS = { household_housing: "housing", household_car: "car", household_dog: "dog" };
// a cell of the tab as a switch: true, false, or null for an empty or unknown value
export const cellBool = (v) => (v === true || String(v).toLowerCase() === "true" ? true : v === false || String(v).toLowerCase() === "false" ? false : null);
