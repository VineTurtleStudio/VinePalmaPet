import { createRoot } from "react-dom/client";

import { Tasks } from "./Tasks";
import "../settings/settings.css";
import "./tasks.css";

const container = document.getElementById("root");
if (!container) throw new Error("#root element is missing");

createRoot(container).render(<Tasks />);
