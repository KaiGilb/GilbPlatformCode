// Key of one recorded BASE answer: the file name and the exact content bytes.
export const baseKey = (file, buf) => file + "|" + Buffer.from(buf).toString("base64");
