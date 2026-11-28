import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import {fileURLToPath} from "node:url";
import {defineConfig} from "vite";

// Сборка кладётся в backend/static/app — её раздаёт FastAPI, отдельный сервер для фронта не нужен.
// VITE_BASE=/skynet/ — когда кабинет открывается по адресу вида https://домен/skynet/.
export default defineConfig({
  base: process.env.VITE_BASE || "/",
  plugins: [tailwindcss(), react()],
  // Поставщик языка из той же копии react-aria, что у HeroUI: иначе календарь не видит русскую локаль.
  resolve: {alias: {"heroui-i18n": fileURLToPath(new URL("./node_modules/@heroui/react/node_modules/react-aria-components/dist/exports/I18nProvider.mjs", import.meta.url))}},
  build: {outDir: "../backend/static/app", emptyOutDir: true, chunkSizeWarningLimit: 2500},
  server: {port: 5273, fs: {allow: [".."]}, proxy: {"/api": "http://127.0.0.1:8795", "/media": "http://127.0.0.1:8795"}},
});
