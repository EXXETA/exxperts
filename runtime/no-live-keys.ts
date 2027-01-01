const HOLDS_A_KEY = /_(?:API_KEY|OAUTH_TOKEN)$|^HF_TOKEN$|^AWS_/;

if (process.env.EXXPERTS_LIVE_TESTS !== "1") {
	for (const name of Object.keys(process.env)) {
		if (HOLDS_A_KEY.test(name)) delete process.env[name];
	}
}
