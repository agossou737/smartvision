import i18n from "i18next";
import { initReactI18next } from "react-i18next";

const files = import.meta.glob<Record<string, unknown>>("./locales/*/*.json", { eager: true, import: "default" });
const resources: Record<string, { translation: Record<string, unknown> }> = {};
for (const [path, messages] of Object.entries(files)) {
  const match = path.match(/locales\/(\w+)\/(\w+)\.json$/);
  if (match) (resources[match[1]] ??= { translation: {} }).translation[match[2]] = messages;
}

i18n.on("languageChanged", (language) => {
  document.documentElement.lang = language;
});
void i18n.use(initReactI18next).init({
  resources,
  lng: "fr",
  fallbackLng: "fr",
  initAsync: false,
  interpolation: { escapeValue: false },
});

export default i18n;
