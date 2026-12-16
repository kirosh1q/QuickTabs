import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import App from "./App";
import "./styles.css";

// В приложении шапка становится заголовком окна (перетаскивается), поэтому интерфейс знает, что он «десктопный».
if (window.quicktabs) document.documentElement.classList.add("desktop");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
