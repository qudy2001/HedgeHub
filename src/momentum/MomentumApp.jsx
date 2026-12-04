import BuilderApp from "../builder/BuilderApp.jsx";
import MomentumWorkspace from "./MomentumWorkspace.jsx";
import "@momentum-design/fonts/dist/css/fonts.css";
import "@momentum-design/tokens/dist/css/typography/complete.css";
import "@momentum-design/tokens/dist/css/theme/webex/light-stable.css";
import "@momentum-design/tokens/dist/css/theme/webex/dark-stable.css";
import "./momentum.css";

// This interface is called Flex and lives at /flex. It was first named after the Momentum design
// resources it is styled with; the folder, class names and the demo storage key keep that name
// so saved demo layouts carry over.
const presentation = {
  basePath: "/flex",
  storageKey: "hedgehub-momentum-demo",
  renderWorkspace: (workspace) => <MomentumWorkspace {...workspace} />,
};
export default function MomentumApp() {
  return <BuilderApp presentation={presentation} />;
}
