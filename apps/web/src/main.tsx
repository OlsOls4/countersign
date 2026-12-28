import "./polyfills";
import "./styles.css";

void Promise.all([import("react"), import("react-dom/client"), import("./App")]).then(
  ([{ createElement, StrictMode }, { createRoot }, { default: App }]) => {
    createRoot(document.getElementById("root")!).render(createElement(StrictMode, null, createElement(App)));
  },
);
