import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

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
  const [hash] = process.argv.slice(4);

  const blob = fs.readFileSync(
    path.join(process.cwd(), ".git", "objects", hash.slice(0, 2), hash.slice(2))
  );

  const content = zlib.unzipSync(blob);
  process.stdout.write(content.subarray(content.indexOf(0) + 1));
};

const hashObject = () => {
  const [name] = process.argv.slice(4);
  const file = fs.readFileSync(path.join(process.cwd(), name));

  const header = `blob ${file.length}\0`;
  const sha1 = crypto
    .createHash("sha1")
    .update(header + file)
    .digest("hex");

  fs.mkdirSync(path.join(process.cwd(), ".git", "objects", sha1.slice(0, 2)), {
    recursive: true,
  });

  fs.writeFileSync(
    path.join(
      process.cwd(),
      ".git",
      "objects",
      sha1.slice(0, 2),
      sha1.slice(2)
    ),
    zlib.deflateSync(header + file)
  );
  process.stdout.write(sha1);
};

const [command] = process.argv.slice(2);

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
    hashObject();
    break;
  }

  default: {
    throw new Error(`Unknown command ${command}`);
  }
}
