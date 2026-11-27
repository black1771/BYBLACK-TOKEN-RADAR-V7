import { readFileSync } from 'node:fs';
import { parseSnapshot } from '../anchored/lib/model.ts';
import { evaluateCategoryModels } from '../v7/category-validation.ts';

const input = process.argv[2];
if (!input) throw new Error('Usage: node experiments/stage4.ts <snapshot.json>');
const snapshot = parseSnapshot(readFileSync(input, 'utf8'));
console.log(JSON.stringify(evaluateCategoryModels(snapshot), null, 2));
