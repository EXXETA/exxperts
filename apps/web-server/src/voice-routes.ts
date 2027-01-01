import { app } from "./server-app.js";
import { isSharedServer } from "./server-hooks.js";
import { registerVoiceApi } from "./voice.js";

// The models are downloaded onto, and run by, the person's own computer, so a
// shared server, which is no one's own, has no voice routes at all.
if (!isSharedServer()) registerVoiceApi(app);
