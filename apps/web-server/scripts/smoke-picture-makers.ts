// The companies that make pictures, for the smokes: one stand-in that answers as OpenAI, Google, OpenRouter and a gateway
// do, with a picture drawn here. No smoke ever asks a real one: each picture costs money.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createCanvas, loadImage } from "@napi-rs/canvas";

export interface PictureAsked { method: string; path: string; headers: http.IncomingHttpHeaders; /** As sent, a form's too. */ body: Buffer; json: Record<string, any> }

/** A lake with mountains and a boat, by day, or by night for a change. */
export function drawnPicture(width: number, height: number, night = false): Buffer {
	const canvas = createCanvas(width, height), on = canvas.getContext("2d");
	const down = (from: number, to: number, ...colours: string[]) => {
		const fill = on.createLinearGradient(0, from * height, 0, to * height);
		colours.forEach((colour, at) => fill.addColorStop(at / (colours.length - 1), colour));
		return fill;
	};
	const shape = (fill: string | ReturnType<typeof down>, points: ReadonlyArray<readonly [number, number]>) => {
		on.fillStyle = fill;
		on.beginPath();
		points.forEach(([x, y], at) => (at === 0 ? on.moveTo(x * width, y * height) : on.lineTo(x * width, y * height)));
		on.closePath();
		on.fill();
	};
	on.fillStyle = night ? down(0, 0.62, "#0b1230", "#1d2a5c", "#4a4f8a") : down(0, 0.62, "#8fc7e8", "#d9ecef", "#fbe3c0");
	on.fillRect(0, 0, width, height);
	if (night) for (let star = 0; star < 90; star += 1) {
		on.fillStyle = `rgba(255,255,255,${0.35 + (star % 5) / 9})`;
		on.fillRect(((star * 379) % 997) / 997 * width, ((star * 211) % 401) / 1000 * height, 2 + (star % 3), 2 + (star % 3));
	}
	on.fillStyle = night ? "#f3efd8" : "#fff4d2";
	on.beginPath();
	on.arc(0.72 * width, 0.2 * height, 0.055 * Math.min(width, height), 0, Math.PI * 2);
	on.fill();
	shape(night ? "#2a3566" : "#9db8c9", [[0, 0.5], [0.14, 0.34], [0.27, 0.45], [0.42, 0.27], [0.58, 0.44], [0.74, 0.33], [0.88, 0.45], [1, 0.38], [1, 0.62], [0, 0.62]]);
	shape(night ? "#e4e8f4" : "#ffffff", [[0.42, 0.27], [0.375, 0.325], [0.41, 0.318], [0.43, 0.335], [0.465, 0.32]]);
	shape(night ? "#18214a" : "#5f8a86", [[0, 0.56], [0.2, 0.46], [0.36, 0.55], [0.55, 0.49], [0.78, 0.56], [1, 0.48], [1, 0.64], [0, 0.64]]);
	on.fillStyle = night ? down(0.62, 1, "#33407c", "#0c1433") : down(0.62, 1, "#b9d9dc", "#3f7f93");
	on.fillRect(0, 0.62 * height, width, 0.38 * height);
	for (let wave = 0; wave < 40; wave += 1) {
		on.fillStyle = night ? "rgba(243,239,216,0.16)" : "rgba(255,255,255,0.28)";
		on.fillRect((0.72 + Math.sin(wave * 1.7) * 0.05 - 0.05) * width, (0.63 + wave * 0.0085) * height, 0.1 * width * Math.abs(Math.cos(wave)), Math.max(2, 0.0025 * height));
	}
	shape("#fdf8ee", [[0.335, 0.52], [0.335, 0.745], [0.46, 0.745]]);
	shape(night ? "#d98a5b" : "#e2683c", [[0.325, 0.56], [0.325, 0.745], [0.24, 0.745]]);
	shape(night ? "#5a2f22" : "#8a3f22", [[0.22, 0.765], [0.48, 0.765], [0.44, 0.81], [0.26, 0.81]]);
	return canvas.toBuffer("image/png");
}

export interface PictureMakers {
	server: http.Server;
	/** Each request for a picture, in turn. */
	asked: PictureAsked[];
	/** What the next requests get instead of a picture, in turn: a status and a body as the company writes it. Status 0: the line breaks. */
	instead: Array<{ status: number; body: unknown }>;
	/** Pictures are answered once this resolves. */
	answers: Promise<void>;
	/** Where each company stands, for a provider's `baseUrl`. */
	at(company: "openai" | "google" | "openrouter" | "gateway"): string;
	/** Off: the gateway neither lists a price nor says what a picture cost. */
	gatewayTells: boolean;
	/** The one model for pictures the gateway lists. */
	gatewayModel: string;
}

export async function pictureMakersStandIn(): Promise<PictureMakers> {
	const server = http.createServer((req, res) => {
		const parts: Buffer[] = [];
		req.on("data", (part) => parts.push(part));
		req.on("end", async () => {
			const body = Buffer.concat(parts), path = req.url ?? "";
			const say = (status: number, answer: unknown, headers: Record<string, string> = {}) => res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(answer));
			if (path === "/gateway/v1/model/info") return say(200, { data: [
				{ model_name: "chat-large", model_info: { mode: "chat" } },
				{ model_name: makers.gatewayModel, model_info: { mode: "image_generation", ...(makers.gatewayTells ? { output_cost_per_image: 0.06 } : {}) } },
			] });
			if (path === "/gateway/v1/models") return say(200, { data: [{ id: "chat-large" }, { id: makers.gatewayModel }] });
			if (req.method !== "POST") return say(404, {});
			const text = body.toString("utf8"), json = (() => { try { return JSON.parse(text); } catch { return {}; } })();
			makers.asked.push({ method: req.method, path, headers: req.headers, body, json });
			await makers.answers;
			const instead = makers.instead.shift();
			if (instead?.status === 0) return void req.socket.destroy();
			if (instead) return say(instead.status, instead.body);
			const size = /(\d{3,4})x(\d{3,4})/.exec(json.size ?? /name="size"\r\n\r\n(\S+)/.exec(body.toString("latin1"))?.[1] ?? "");
			const named = /(\d+):(\d+)/.exec(json.aspect_ratio ?? json.generationConfig?.imageConfig?.aspectRatio ?? "");
			const [width, height] = size ? [Number(size[1]), Number(size[2])] : named ? [1024, Math.round(1024 * Number(named[2]) / Number(named[1]))] : [1024, 1024];
			const changes = path.endsWith("/edits") || Boolean(json.input_references) || Boolean(json.contents?.[0]?.parts?.[0]?.inline_data);
			const drawn = drawnPicture(width, height, changes).toString("base64");
			if (path.startsWith("/google/")) return say(200, { candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: drawn } }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 1120, candidatesTokensDetails: [{ modality: "IMAGE", tokenCount: 1120 }] } });
			if (path.startsWith("/openrouter/")) return say(200, { data: [{ b64_json: drawn }], usage: { cost: 0.0341 } });
			if (path.startsWith("/gateway/")) return say(200, { data: [{ b64_json: drawn }] }, makers.gatewayTells ? { "x-litellm-response-cost": "0.061" } : {});
			return say(200, { data: [{ b64_json: drawn }], usage: { input_tokens: changes ? 1100 : 60, input_tokens_details: { text_tokens: 60, image_tokens: changes ? 1040 : 0 }, output_tokens: 1400, total_tokens: changes ? 2500 : 1460 } });
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	const makers: PictureMakers = { server, asked: [], instead: [], answers: Promise.resolve(), gatewayTells: true, gatewayModel: "team-pictures", at: (company) => `${base}/${company}/v1` };
	return makers;
}

/** The size of a picture's bytes. */
export const sizeOf = async (bytes: Buffer): Promise<[number, number]> => { const { width, height } = await loadImage(bytes); return [width, height]; };
