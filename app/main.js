import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const [command, flag, param] = process.argv.slice(2);

const createGitDirectory = () => {
  fs.mkdirSync(path.join(process.cwd(), ".git"), { recursive: true });
  fs.mkdirSync(path.join(process.cwd(), ".git", "objects"), {
    recursive: true,
  });
  fs.mkdirSync(path.join(process.cwd(), ".git", "refs"), { recursive: true });

  fs.writeFileSync(
    path.join(process.cwd(), ".git", "HEAD"),
    "ref: refs/heads/main\n"
  );
  process.stdout.write("Initialized git directory\n");
};

const readBlobFile = () => {
  const hash = param;

  const blob = fs.readFileSync(
    path.join(process.cwd(), ".git", "objects", hash.slice(0, 2), hash.slice(2))
  );

  const content = zlib.unzipSync(blob);
  process.stdout.write(content.subarray(content.indexOf(0) + 1));
};

const writeObject = (type, content) => {
  const buffer = Buffer.concat([
    Buffer.from(`${type} ${content.length}\0`),
    content,
  ]);

  const hash = crypto.createHash("sha1").update(buffer).digest("hex");

  const objectDirectory = path.join(
    process.cwd(),
    ".git",
    "objects",
    hash.slice(0, 2)
  );

  const objectPath = path.join(objectDirectory, hash.slice(2));

  if (!fs.existsSync(objectPath)) {
    fs.mkdirSync(objectDirectory, { recursive: true });
    fs.writeFileSync(objectPath, zlib.deflateSync(buffer));
  }

  return hash;
};

const hashObject = (filePath) => writeObject("blob", fs.readFileSync(filePath));

const showTree = () => {
  const sha = param;
  const directory = sha.slice(0, 2);
  const fileName = sha.slice(2);

  const filePath = path.join(
    process.cwd(),
    ".git",
    "objects",
    directory,
    fileName
  );

  const content = zlib.inflateSync(fs.readFileSync(filePath));
  const objectHashBytes = 20;
  let offset = content.indexOf(0) + 1;

  while (offset < content.length) {
    const nameStart = content.indexOf(32, offset) + 1;
    const nameEnd = content.indexOf(0, nameStart);
    process.stdout.write(content.subarray(nameStart, nameEnd));
    process.stdout.write("\n");
    offset = nameEnd + 1 + objectHashBytes;
  }
};

const sortKey = (entry) =>
  Buffer.from(entry.mode === "40000" ? `${entry.file}/` : entry.file);

const writeTree = (basePath) => {
  const entries = [];

  for (const file of fs.readdirSync(basePath)) {
    if (file === ".git") {
      continue;
    }

    const filePath = path.join(basePath, file);
    const stat = fs.lstatSync(filePath);

    if (stat.isDirectory()) {
      const sha = writeTree(filePath);

      if (sha !== null) {
        entries.push({ mode: "40000", sha, file });
      }
    } else if (stat.isSymbolicLink()) {
      const sha = writeObject(
        "blob",
        fs.readlinkSync(filePath, { encoding: "buffer" })
      );

      entries.push({ mode: "120000", sha, file });
    } else if (stat.isFile()) {
      // Git records the owner execute bit in the tree entry mode.
      // oxlint-disable-next-line no-bitwise
      const mode = (stat.mode & 0o100) === 0 ? "100644" : "100755";
      entries.push({ mode, sha: hashObject(filePath), file });
    }
  }

  if (entries.length === 0 && basePath !== process.cwd()) {
    return null;
  }

  entries.sort((a, b) => Buffer.compare(sortKey(a), sortKey(b)));

  const content = Buffer.concat(
    entries.map((entry) =>
      Buffer.concat([
        Buffer.from(`${entry.mode} ${entry.file}\0`),
        Buffer.from(entry.sha, "hex"),
      ])
    )
  );

  return writeObject("tree", content);
};

const commitTree = () => {
  const args = process.argv.slice(3);
  const [treeSha] = args.slice(3);
  const parendId = args.indexOf("-p");
  const messageId = args.indexOf("-m");
  const parentSha = parendId === -1 ? null : args[parendId + 1];
  const message = messageId === -1 ? "" : args[messageId + 1];
  const time = `${Math.floor(Date.now() / 1000).toString()} +0000`;
  const author = "Dev <dev@example.com>";

  let content = `tree ${treeSha}\n`;

  if (parentSha) {
    content += `parent ${parentSha}\n`;
  }

  content += `author ${author} ${time}\n`;
  content += `commiter ${author} ${time}\n`;
  content += `\n${message}\n`;

  const contenBuffer = Buffer.from(content);
  const header = Buffer.from(`commit ${contenBuffer.length}\0`);
  const result = Buffer.concat([header, contenBuffer]);
  const sha = crypto.createHash("sha1").update(result).digest("hex");

  const folder = sha.slice(0, 2);
  const file = sha.slice(2);
  const folderPath = path.join(process.cwd(), ".git", "objects", folder);
  fs.mkdirSync(folderPath, { recursive: true });
  fs.writeFileSync(path.join(folderPath, file), zlib.deflateSync(result));

  return sha;
};

switch (command) {
  case "init": {
    createGitDirectory();
    break;
  }

  case "cat-file": {
    readBlobFile();
    break;
  }

  case "hash-object": {
    if (flag === "-w") {
      process.stdout.write(hashObject(param));
    }

    break;
  }

  case "ls-tree": {
    if (flag === "--name-only") {
      showTree();
    }

    break;
  }

  case "write-tree": {
    process.stdout.write(writeTree(process.cwd()));
    break;
  }

  case "commit-tree": {
    process.stdout.write(commitTree());
    break;
  }

  default: {
    throw new Error(`Unknown command ${command}`);
  }
}
