// Prints how many AI answers are being written in NKR right now. Only reads the app's database.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";

const file = path.join(os.homedir(), ".t3", "userdata", "statev2.sqlite");
if (!fs.existsSync(file)) {
  console.log(0);
} else {
  const { n } = new DatabaseSync(file, { readOnly: true })
    .prepare(
      "select count(*) n from orchestration_v2_projection_runs where status not in ('completed','failed','interrupted','cancelled','rolled_back')",
    )
    .get();
  console.log(n);
}
