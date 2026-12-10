import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

// You can use print statements as follows for debugging, they'll be visible when running tests.
console.error("Logs from your program will appear here!");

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

  const content = zlib.unzipSync(blob).toString();
  process.stdout.write(content.slice(content.indexOf("\0x00") + 1));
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

  default: {
    throw new Error(`Unknown command ${command}`);
  }
}
