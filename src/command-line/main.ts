import { ThinFactoryCommandLine } from "./thin-factory-command-line.ts";

process.exitCode = await new ThinFactoryCommandLine(process.stdout).run(process.argv.slice(2));
