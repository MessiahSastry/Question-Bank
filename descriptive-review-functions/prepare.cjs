"use strict";
const fs = require("node:fs"),
  path = require("node:path");
for (const name of ["core.cjs", "router.cjs", "question-papers.cjs"])
  fs.copyFileSync(
    path.join(__dirname, "..", "descriptive-review", name),
    path.join(__dirname, name),
  );

