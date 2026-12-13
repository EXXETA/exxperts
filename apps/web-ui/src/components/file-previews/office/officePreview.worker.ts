// Adapted from T3 Code (MIT). See LICENSE.t3code.
// Bounds an Office file's zip in a worker of its own, under T3 Code's limits, before an engine opens it.
import { enginePort } from "./engine-port";
import { prepareOffice } from "./officeArchive";
import type { OfficeWorkerRequest, OfficeWorkerResult } from "./officePreviewProtocol";
import { previewFailure } from "./previewFailure";

void enginePort().then((port) => {
  const reply = (result: OfficeWorkerResult) =>
    port.postMessage(result, { transfer: "bytes" in result ? [result.bytes] : [] });

  port.addEventListener("message", (event: MessageEvent<OfficeWorkerRequest>) => {
    void prepareOffice(event.data.bytes, event.data.kind)
      .then((prepared) => reply({ type: event.data.kind, ...prepared }))
      .catch((cause: unknown) => reply({ type: "error", ...previewFailure(cause, "parse-failed") }));
  });
  port.start();
});
