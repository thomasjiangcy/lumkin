import { execFileSync } from "node:child_process";

const name = "lumkin-otel";

const running = execFileSync("docker", ["ps", "--quiet", "--filter", `name=^${name}$`], {
  encoding: "utf8",
}).trim();

if (running === "") {
  execFileSync(
    "docker",
    [
      "run",
      "--detach",
      "--rm",
      "--name",
      name,
      "-p",
      "3000:3000",
      "-p",
      "4318:4318",
      "grafana/otel-lgtm",
    ],
    { stdio: "inherit" },
  );
  console.error("Logs, traces and metrics: http://localhost:3000");
}
