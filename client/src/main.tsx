import { createRoot } from "react-dom/client";
import "./css/app.css";
import { AppRouter } from "./routes/index.tsx";

createRoot(document.getElementById("root")!).render(<AppRouter />);
