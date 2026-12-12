const GAME_TERMS = /pubg|free\s*fire|freefire|jawaker|8\s*ball|ball\s*pool|yalla\s*ludo|ludo\s*king|knives\s*out|clash\s*of\s*clans|clash\s*roy|mobile\s*legends|roblox|fortnite|valorant|league\s*of\s*legends|epic\s*games|whiteout|whithout|survival|project\s*entropy|game|gaming|\u0623\u0644\u0639\u0627\u0628|\u0627\u0644\u0639\u0627\u0628|\u0628\u0628\u062c\u064a|\u0641\u0631\u064a\s*\u0641\u0627\u064a\u0631/i;

const isGameItem = (item = {}) => GAME_TERMS.test([
  item.item_group, item.custom_item_group_name_ar, item.item_code, item.item_name,
  item.web_item_name, item.custom_item_name_ar, item.name, item.category_name,
  item.group, item.title, item.label,
].filter((value) => typeof value === 'string').join(' '));

const hideGameCategories = (value) => {
  if (Array.isArray(value)) return value.filter((item) => !isGameItem(typeof item === 'string' ? { name: item } : item))
    .map(hideGameCategories);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !isGameItem({ name: key }))
    .map(([key, item]) => [key, hideGameCategories(item)]));
  return value;
};

module.exports = { isGameItem, hideGameCategories };
