import { createRoot } from "react-dom/client";

import { Chat } from "./Chat";
import "../settings/settings.css";
import "./chat.css";

const container = document.getElementById("root");
if (!container) throw new Error("#root element is missing");

createRoot(container).render(<Chat />);
