// Inputs of safeHistory.parity.qa.test.mjs, shared with safeHistory.recordBase.mjs (so the recorded BASE answers cover exactly these rows).
// Built from parts so this file holds no key-like literal.
export const AWS_VALUE = "wJalrXUtnFEMI/K7MDENG/" + "bPxRfiCYEXAMPLEKEY";

/**
 * [id, text, value (what must not survive redaction), prefix (the name before the keyword that stays), "step1" when BASE has the pattern, file name the scan is given (default x.txt)]
 * A config-file-only password (c7, D-S3-3) is scanned under a config file name: under x.txt it is not flagged, by design.
 * `step1` rows: NEW must equal BASE. Others: NEW must equal the intended answer; BASE is shown.
 */
export const CATCH = [
  ["c1", 'const JWT_SECRET = "abcd1234efgh5678ijkl";', "abcd1234efgh5678ijkl", "const JWT_"],
  ["c2", "MY_APP_JWT_SECRET=abcd1234efgh5678ijkl", "abcd1234efgh5678ijkl", "MY_APP_JWT_"],
  ["c3", "jwt-secret: 'abcd1234efgh5678ijkl'", "abcd1234efgh5678ijkl", "jwt-"],
  ["c4", 'CLIENT_SECRET="  abcd1234efgh5678ijkl  "', "abcd1234efgh5678ijkl", "CLIENT_"],
  ["c5", "DB_PASSWORD=hunter2hunter2", "hunter2hunter2", "DB_"],
  ["c6", 'db.password = "Tr0ub4dor&3"', "Tr0ub4dor&3", "db."],
  ["c7", "spring.datasource.password: Tr0ub4dor3", "Tr0ub4dor3", "spring.datasource.", undefined, "application.yml"],
  ["c8", `aws_secret_access_key = ${AWS_VALUE}`, AWS_VALUE, "", "step1"],
  ["c8b", `aws_secret_access_key="${AWS_VALUE}"`, AWS_VALUE, "", "step1"],
  ["c8c", `aws_secret_access_key=    "${AWS_VALUE}"`, AWS_VALUE, "", "step1"],
  ["c9", `AWS_SECRET_ACCESS_KEY:${AWS_VALUE}`, AWS_VALUE, "", "step1"],
];
export const NOT_CATCH = [
  ["n1", "JWT_SECRET=changeme"],
  ["n2", 'JWT_SECRET =   "changeme"'],
  ["n3", 'JWT_SECRET = " changeme"'],
  ["n4", 'JWT_SECRET="<your-secret>"'],
  ["n5", "JWT_SECRET=${JWT_SECRET}"],
  ["n6", "password: process.env.PASSWORD"],
  ["n7", 'JWT_SECRET = "xxxxxxxx"'],
];
/** The declared loss (D-S2-4): a bare, unquoted value whose first digit comes after 64 characters. */
export const LOSS = "JWT_SECRET=" + "a".repeat(65) + "1";
export const JUST_INSIDE = "JWT_SECRET=" + "a".repeat(64) + "1";


/** Known-answer inputs, scanned under k.txt: BASE flags the PEM header and not the sentence. */
export const KNOWN_PEM = "-----BEGIN " + "RSA PRIVATE" + " KEY-----\nAAAA\n";
export const KNOWN_PROSE = "just a sentence";
