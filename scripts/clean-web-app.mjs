import { rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const docsDir = join(process.cwd(), 'docs');
const appDir = join(docsDir, 'app');

mkdirSync(docsDir, { recursive: true });
rmSync(appDir, { recursive: true, force: true });
writeFileSync(join(docsDir, '.nojekyll'), '');
