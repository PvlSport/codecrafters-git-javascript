import crypto from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import { promisify } from "node:util";
import zlib from "node:zlib";

const inflateAsync = promisify(zlib.inflate);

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

const writeObject = (type, content, workDir = process.cwd()) => {
  const buffer = Buffer.concat([
    Buffer.from(`${type} ${content.length}\0`),
    content,
  ]);

  const hash = crypto.createHash("sha1").update(buffer).digest("hex");

  const objectDirectory = path.join(
    workDir,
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
  const [treeSha] = args;
  const parentId = args.indexOf("-p");
  const messageId = args.indexOf("-m");
  const parentSha = parentId === -1 ? null : args[parentId + 1];
  const message = messageId === -1 ? "" : args[messageId + 1];
  const time = `${Math.floor(Date.now() / 1000).toString()} +0000`;
  const author = "Dev <dev@example.com>";

  let content = `tree ${treeSha}\n`;

  if (parentSha) {
    content += `parent ${parentSha}\n`;
  }

  content += `author ${author} ${time}\n`;
  content += `committer ${author} ${time}\n`;
  content += `\n${message}\n`;

  return writeObject("commit", Buffer.from(content));
};

const fetchRefsWithLogging = (repoUrl) =>
  // Adapt the callback-based HTTPS API to a promise.
  // oxlint-disable-next-line promise/avoid-new
  new Promise((resolve, reject) => {
    const url = new URL(`${repoUrl}/info/refs?service=git-upload-pack`);

    const req = https.request(url, (res) => {
      if (res.statusCode !== 200) {
        return reject(new Error(`HTTP ${res.statusCode}`));
      }

      const data = [];

      res.on("data", (c) => data.push(c));

      res.on("end", () => {
        const buffer = Buffer.concat(data);
        resolve(buffer);
      });
    });

    req.on("error", reject);
    req.end();
  });

const parsePktLines = (buffer) => {
  let cursor = 0;
  const lines = [];

  while (cursor < buffer.length) {
    const lengthHeader = buffer.toString("utf-8", cursor, cursor + 4);
    cursor += 4;

    if (lengthHeader === "0000") {
      lines.push({ type: "flush", data: null });
      continue;
    }

    const length = Number.parseInt(lengthHeader, 16);

    if (Number.isNaN(length) || length === 0) {
      continue;
    }

    const content = buffer
      .toString("utf-8", cursor, cursor + (length - 4))
      .trim();

    lines.push({ type: "data", data: content });

    cursor += length - 4;
  }

  return lines;
};

const fetchPackfile = (repoUrl, wantHash) =>
  // Adapt the callback-based HTTPS API to a promise.
  // oxlint-disable-next-line promise/avoid-new
  new Promise((resolve, reject) => {
    const url = new URL(`${repoUrl}/git-upload-pack`);
    const caps = "multi_ack_detailed side-band-64k agent=git/node-clone";
    const wantLine = `want ${wantHash} ${caps}\n`;
    const length = (wantLine.length + 4).toString(16).padStart(4, "0");
    const body = `${length}${wantLine}00000009done\n`;

    const options = {
      method: "POST",
      headers: {
        "Content-Type": "application/x-git-upload-pack-request",
        "user-agent": "git/node-clone",
      },
    };

    const req = https.request(url, options, (res) => {
      if (res.statusCode !== 200) {
        return reject(new Error(`HTTP ${res.statusCode}`));
      }

      const chunks = [];
      let totalSize = 0;

      res.on("data", (chunk) => {
        chunks.push(chunk);
        totalSize += chunk.length;
        process.stdout.write(
          `\rDownloaded: ${(totalSize / 1024).toFixed(2)} KB`
        );
      });

      res.on("end", () => {
        resolve(Buffer.concat(chunks));
      });
    });

    req.on("error", reject);
    req.write(body);
    req.end();
  });

const demuxSideband = (buffer) => {
  const packetDataParts = [];
  let cursor = 0;

  while (cursor < buffer.length) {
    const lengthHex = buffer.toString("utf-8", cursor, cursor + 4);
    cursor += 4;

    if (lengthHex === "0000") {
      continue;
    }

    const length = Number.parseInt(lengthHex, 16);

    if (Number.isNaN(length)) {
      break;
    }

    const remaining = length - 4;
    const payload = buffer.slice(cursor, cursor + remaining);
    cursor += remaining;

    if (payload.toString("utf-8") === "NAK\n") {
      continue;
    }

    const [channel] = payload;
    const content = payload.subarray(1);

    if (channel === 1) {
      packetDataParts.push(content);
    } else if (channel === 2) {
      process.stdout.write(`[REMOTE]: ${content.toString("utf-8")}`);
    } else if (channel === 3) {
      throw new Error(`Remote error: ${content.toString("utf-8")}`);
    }
  }

  return Buffer.concat(packetDataParts);
};

// Git pack headers and delta instructions encode fields as bit masks.
/* oxlint-disable no-bitwise */
class PackParser {
  constructor(buffer) {
    this.buffer = buffer;
    this.cursor = 0;
    this.objects = [];
  }

  read(bytes) {
    const chunk = this.buffer.slice(this.cursor, this.cursor + bytes);
    this.cursor += bytes;

    return chunk;
  }

  async parse() {
    const sig = this.read(4).toString("utf-8");

    if (sig !== "PACK") {
      throw new Error("Invalid signature");
    }

    // Version
    this.read(4);

    // Object count
    const numObjects = this.read(4).readUInt32BE(0);

    for (let i = 0; i < numObjects; i += 1) {
      // Each object advances the shared cursor to the next compressed stream.
      // oxlint-disable-next-line no-await-in-loop
      await this.parseObject(i);
    }

    return this.objects;
  }

  async parseObject(index) {
    const objStartOffset = this.cursor;
    let [byte] = this.read(1);
    const typeId = (byte & 0x70) >> 4;
    let size = byte & 0x0f;
    let shift = 4;

    while (byte & 0x80) {
      [byte] = this.read(1);
      size += (byte & 0x7f) << shift;
      shift += 7;
    }

    const typeMap = {
      1: "COMMIT",
      2: "TREE",
      3: "BLOB",
      4: "TAG",
      6: "OFS_DELTA",
      7: "REF_DELTA",
    };

    const typeStr = typeMap[typeId] || "UNKNOWN";

    let deltaBase = null;

    if (typeId === 6) {
      let [offsetByte] = this.read(1);
      let offset = offsetByte & 0x7f;

      while (offsetByte & 0x80) {
        [offsetByte] = this.read(1);
        offset = ((offset + 1) << 7) | (offsetByte & 0x7f);
      }

      deltaBase = objStartOffset - offset;
    } else if (typeId === 7) {
      deltaBase = this.read(20).toString("hex");
    }

    const { buffer: data, engine } = await inflateAsync(
      this.buffer.slice(this.cursor),
      { info: true }
    );

    this.cursor += engine.bytesWritten;

    this.objects.push({
      index,
      offset: objStartOffset,
      type: typeStr,
      typeId,
      size,
      deltaBase,
      data,
    });
  }
}

const applyDelta = (baseBuf, deltaBuf) => {
  let cursor = 0;

  const readVarInt = () => {
    let byte;
    let num = 0;
    let shift = 0;

    do {
      byte = deltaBuf[cursor];
      cursor += 1;
      num |= (byte & 0x7f) << shift;
      shift += 7;
    } while (byte & 0x80);

    return num;
  };

  readVarInt();
  const targetSize = readVarInt();
  const targetBuf = Buffer.alloc(targetSize);
  let targetIdx = 0;

  while (cursor < deltaBuf.length) {
    const opcode = deltaBuf[cursor];
    cursor += 1;

    if ((opcode & 0x80) === 0) {
      const length = opcode & 0x7f;

      deltaBuf.copy(targetBuf, targetIdx, cursor, cursor + length);
      cursor += length;
      targetIdx += length;
    } else {
      let offset = 0;
      let size = 0;

      if (opcode & 0x01) {
        offset = deltaBuf[cursor];
        cursor += 1;
      }

      if (opcode & 0x02) {
        offset |= deltaBuf[cursor] << 8;
        cursor += 1;
      }

      if (opcode & 0x04) {
        offset |= deltaBuf[cursor] << 16;
        cursor += 1;
      }

      if (opcode & 0x08) {
        offset |= deltaBuf[cursor] << 24;
        cursor += 1;
      }

      if (opcode & 0x10) {
        size = deltaBuf[cursor];
        cursor += 1;
      }

      if (opcode & 0x20) {
        size |= deltaBuf[cursor] << 8;
        cursor += 1;
      }

      if (opcode & 0x40) {
        size |= deltaBuf[cursor] << 16;
        cursor += 1;
      }

      if (size === 0) {
        size = 0x1_00_00;
      }

      baseBuf.copy(targetBuf, targetIdx, offset, offset + size);
      targetIdx += size;
    }
  }

  return targetBuf;
};

/* oxlint-enable no-bitwise */

const computeHash = (obj) => {
  const data = obj.resolvedData ?? obj.data;
  const header = Buffer.from(`${obj.type.toLowerCase()} ${data.length}\0`);

  const store = Buffer.concat([header, data]);

  return crypto.createHash("sha1").update(store).digest("hex");
};

const resolveAllDeltas = (objects) => {
  const offsetMap = new Map();
  const hashMap = new Map();

  for (const obj of objects) {
    offsetMap.set(obj.offset, obj);
  }

  for (const obj of objects) {
    if (obj.typeId !== 6 && obj.typeId !== 7) {
      obj.resolvedData = obj.data;
      const hash = computeHash(obj);
      hashMap.set(hash, obj);
    }
  }

  const resolve = (obj) => {
    if (obj.resolvedData) {
      return obj.resolvedData;
    }

    const baseObj =
      obj.typeId === 6
        ? offsetMap.get(obj.deltaBase)
        : hashMap.get(obj.deltaBase);

    if (!baseObj) {
      throw new Error(
        `Base object not found for ${
          obj.typeId === 6 ? `offset ${obj.deltaBase}` : `hash ${obj.deltaBase}`
        }`
      );
    }

    obj.resolvedData = applyDelta(resolve(baseObj), obj.data);
    obj.type = baseObj.type;

    const hash = computeHash(obj);
    hashMap.set(hash, obj);

    return obj.resolvedData;
  };

  for (const obj of objects) {
    resolve(obj);
  }

  return objects;
};

const extractTree = (treeHash, currentPath, objMap) => {
  const treeObj = objMap.get(treeHash);

  if (!treeObj) {
    return;
  }

  const buffer = treeObj.resolvedData;
  let cursor = 0;

  while (cursor < buffer.length) {
    const modeEnd = buffer.indexOf(" ", cursor);
    const nameEnd = buffer.indexOf(0, cursor);

    if (modeEnd === -1 || nameEnd === -1) {
      break;
    }

    const name = buffer.slice(modeEnd + 1, nameEnd).toString("utf-8");
    const hash = buffer.slice(nameEnd + 1, nameEnd + 21).toString("hex");
    cursor = nameEnd + 21;

    const entryPath = path.join(currentPath, name);
    const object = objMap.get(hash);

    if (object) {
      if (object.type === "BLOB") {
        fs.writeFileSync(entryPath, object.resolvedData);
      } else if (object.type === "TREE") {
        if (!fs.existsSync(entryPath)) {
          fs.mkdirSync(entryPath);
        }

        extractTree(hash, entryPath, objMap);
      }
    }
  }
};

const clone = async () => {
  const [repoUrl, targetDir] = process.argv.slice(3);

  try {
    if (targetDir) {
      fs.mkdirSync(targetDir, { recursive: true });
    }

    const workDir = targetDir || ".";

    // 1 Discovery
    const refsBuffer = await fetchRefsWithLogging(repoUrl);
    const lines = parsePktLines(refsBuffer);
    const headLine = lines.find((l) => l.data && l.data.includes("HEAD"));

    if (!headLine) {
      throw new Error("No HEAD found");
    }

    const [wantHash] = headLine.data.split(" ");

    // 2 Negotiation
    const rawResponse = await fetchPackfile(repoUrl, wantHash);

    // 3 Demux
    const purePackfile = demuxSideband(rawResponse);

    // 4 Parse
    const packParser = new PackParser(purePackfile);
    const rawObjects = await packParser.parse();

    // 5 Resolve
    const resolvedObjects = resolveAllDeltas(rawObjects);

    // 6 Create .git directory structure
    const gitDir = path.join(workDir, ".git");
    fs.mkdirSync(path.join(gitDir, "objects"), { recursive: true });
    fs.mkdirSync(path.join(gitDir, "refs", "heads"), { recursive: true });
    fs.writeFileSync(path.join(gitDir, "HEAD"), `ref: refs/heads/main\n`);

    // Write all objects to .git/objects
    const objMap = new Map();

    for (const obj of resolvedObjects) {
      const hash = writeObject(
        obj.type.toLowerCase(),
        Buffer.from(obj.resolvedData),
        workDir
      );

      objMap.set(hash, obj);
    }

    // Write HEAD ref
    fs.writeFileSync(
      path.join(gitDir, "refs", "heads", "main"),
      `${wantHash}\n`
    );

    // 7 Checkout
    const commitObj = objMap.get(wantHash);

    const [, treeHash] = commitObj.resolvedData
      .toString("utf-8")
      .match(/tree (?<treeHash>[0-9a-f]{40})/u);

    extractTree(treeHash, workDir, objMap);
  } catch (error) {
    console.error("ERROR:", error.message);
    process.exitCode = 1;
  }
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

  case "clone": {
    await clone();
    break;
  }

  default: {
    throw new Error(`Unknown command ${command}`);
  }
}
