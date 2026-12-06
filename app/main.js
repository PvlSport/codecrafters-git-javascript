import fs from "node:fs";
import path from "node:path";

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

const [command] = process.argv.slice(2);

switch (command) {
  case "init": {
    createGitDirectory();
    break;
  }

  default: {
    throw new Error(`Unknown command ${command}`);
  }
}
