import React from "react";
import ReactDOM from "react-dom/client";
import { lazy, Suspense } from "react";
import "./styles.css";

import { canonicalPath, modeOf } from "./appMode.js";

// Old addresses keep working without a reload: "/" opens Main (the Builder), /momentum is now /flex,
// and the Legacy pages moved under /legacy.
const path = canonicalPath(window.location.pathname);
if (path !== window.location.pathname) {
  window.history.replaceState(window.history.state, "", path + window.location.search + window.location.hash);
}

// Separate roots avoid mounting the Legacy dashboard's data polling in Main and Flex.
// The admin pages belong to no mode and render inside the Legacy shell.
const mode = modeOf(path);

// Each branch gets its own lazy() call with an unconditional import() so Vite
// can statically trace per-chunk CSS dependencies. A single lazy() wrapping a
// ternary of imports only generates preload deps for one branch, silently
// dropping the CSS for the others.
const ClassicApp = lazy(() => import("./App.jsx"));
const BuilderApp = lazy(() => import("./builder/BuilderApp.jsx"));
const MomentumApp = lazy(() => import("./momentum/MomentumApp.jsx"));
const App = mode === "flex" ? MomentumApp : mode === "builder" ? BuilderApp : ClassicApp;

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <Suspense fallback={<div style={{ padding: 32 }}>Loading HedgeHub…</div>}>
      <App />
    </Suspense>
  </React.StrictMode>,
);
