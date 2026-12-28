// The runtime installation omits devDependencies, including cross-env.
process.env.NODE_ENV = "production";
require("../dist/index.cjs");
