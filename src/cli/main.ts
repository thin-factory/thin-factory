import { CompositionRoot } from "./composition-root.ts";
import { FactoryProgram } from "./program.ts";

await FactoryProgram.create(new CompositionRoot(process.env, process.cwd())).parseAsync(process.argv);
