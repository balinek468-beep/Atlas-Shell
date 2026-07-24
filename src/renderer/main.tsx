import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles/tokens.css";
import "./styles/glass.css";
import "./styles/motion.css";
import "./styles/shell.css";
import "./styles/premium.css";
import "./styles/accessibility.css";

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("ATLAS Shell root element was not found.");
}

createRoot(rootElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
