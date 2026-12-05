// Fixtures for GitHubSync Step 2 (Step.SafeHistory): the wider secret set and the near-misses.
// Every key-like literal is built from parts at run time, so this file holds none (a push scanner would flag it).
//
// WIDER13 is RECONSTRUCTED. The tester's own 13 fixtures are not in src/. The QA reports name 10 of the shapes (Stripe sk_live_,
// Google AIza, npm _authToken, .envrc, id_ecdsa, .pfx, a JSON password, a Slack webhook, a UTF-16 key, a JWT secret) and, in
// the retest, the 3 that were still missed (JSON password, Slack webhook URL, JWT_SECRET= value). The other 3 slots here are
// common real shapes that the scanner already caught. `known: "miss"` marks the 3 gaps this step closes.

const BEGIN = "-----BEGIN ";
export const PEM = BEGIN + "RSA PRIVATE" + " KEY-----\nMIIEow" + "A".repeat(60) + "\n-----END RSA PRIVATE KEY-----\n";

/** [id, file name, content, what it is, "miss" when the Step 1 scanner let it through, the part of the content that must never reach git (null: the shape is a file name only)]. */
export const WIDER13 = [
  ["w01", "w01-stripe.txt", "sk_live_" + "a".repeat(24), "Stripe live key", undefined, "a".repeat(24)],
  ["w02", "w02-google.txt", "AIza" + "B".repeat(35), "Google API key", undefined, "B".repeat(35)],
  ["w03", ".npmrc", "//registry.npmjs.org/:_authToken=npm_" + "a".repeat(36), "npm auth token", undefined, "a".repeat(36)],
  ["w04", ".envrc", "export TOKEN=1", ".envrc file name", undefined, null],
  ["w05", "id_ecdsa", "k", "SSH key file name", undefined, null],
  ["w06", "cert.pfx", "binary", ".pfx certificate store name", undefined, null],
  ["w07", "config.json", JSON.stringify({ db: { user: "app", password: "hunter2-Tr0ub4dor&3" } }, null, 2), "a JSON password", "miss", "hunter2-Tr0ub4dor&3"],
  ["w08", "notify.txt", "WEBHOOK=https://hooks.slack.com/services/T" + "01234ABCD/B" + "09876ZYXW/" + "a1B2c3D4e5F6g7H8i9J0k1L2", "a Slack webhook URL", "miss", "a1B2c3D4e5F6g7H8i9J0k1L2"],
  ["w09", "w09-utf16.txt", Buffer.from(PEM, "utf16le"), "a PEM key saved as UTF-16", undefined, "MIIEow"],
  ["w10", "w10-jwt.txt", "JWT_SECRET=" + "9f8e7d6c5b4a39281706f5e4d3c2b1a0", "a JWT_SECRET= value", "miss", "9f8e7d6c5b4a39281706f5e4d3c2b1a0"],
  ["w11", "credentials.json", '{"client_secret":"GOCSPX-' + "a".repeat(28) + '"}', "Google client secret", undefined, "a".repeat(28)],
  ["w12", "w12-slack-xoxe.txt", "xoxe-1-" + "a".repeat(20), "Slack xoxe token", undefined, "a".repeat(20)],
  ["w13", "w13-aws.ini", "aws_secret_access_key = " + "wJalrXUtnFEMI/K7MDENG/" + "bPxRfiCYEXAMPLEKEY", "AWS secret key", undefined, "bPxRfiCYEXAMPLEKEY"],
];

/** Strings that look near to a secret but are not one: they must NOT be flagged (a flag keeps a whole file out of history). */
export const NEAR_MISSES = [
  ["password read from a request", "const password = req.body.password;"],
  ["password type", "password: string;"],
  ["JWT_SECRET from the environment", "JWT_SECRET=process.env.JWT_SECRET"],
  ["JS const from the environment", "const JWT_SECRET = process.env.JWT_SECRET;"],
  ["empty JSON password", '{"password": ""}'],
  ["templated JSON password", '{"password": "${PASSWORD}"}'],
  ["placeholder password", 'password: "<your password>"'],
  ["short password", '{"password": "abc"}'],
  ["JWT_SECRET changeme", "JWT_SECRET=changeme"],
  ["JWT_SECRET placeholder", "JWT_SECRET=<your-secret-here>"],
  ["secret name, identifier value", "secret: generateLongRandomIdentifierName"],
  ["webhook host only", "see https://hooks.slack.com/services/XXX for the format"],
  ["webhook docs without ids", "https://hooks.slack.com/services/"],
  ["prose about passwords", "Reset your password from the login page; the password must be long."],
  ["sk- in a word", "the task-queue-worker-process-handles-everything-listed"],
];
