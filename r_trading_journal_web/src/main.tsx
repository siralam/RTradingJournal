import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./styles/globals.css";

// Initialize i18n - must be imported before App
import "./i18n";

createRoot(document.getElementById("root")!).render(<App />);
  