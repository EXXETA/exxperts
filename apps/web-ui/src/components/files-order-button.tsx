import { useRef, useState } from "react";
import { setFilesOrder, useFilesOrder } from "../files-order";
import { said } from "../words";
import { Choices } from "./choices-menu";
import { SortIcon } from "./icons";

export function FilesOrderButton() {
	const by = useFilesOrder(), [open, setOpen] = useState(false), button = useRef<HTMLButtonElement>(null);
	const label = said("Order of the files");
	return (
		<div className="ff-order">
			<button ref={button} type="button" className="rs-btn rs-btn-icon rs-btn-quiet" title={label} aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><SortIcon /></button>
			{open && <Choices label={label} choices={[
				{ label: "Newest first", on: by === "newest", pick: () => setFilesOrder("newest") },
				{ label: "Name A→Z", on: by === "name", pick: () => setFilesOrder("name") },
			]} onClose={(byKey) => { setOpen(false); if (byKey) button.current?.focus(); }} />}
		</div>
	);
}
