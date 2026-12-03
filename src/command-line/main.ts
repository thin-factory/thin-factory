import { FactoryCommandLine } from "./thin-factory-command-line.ts";

process.exitCode = await new FactoryCommandLine(process.stdout).run(process.argv.slice(2));
