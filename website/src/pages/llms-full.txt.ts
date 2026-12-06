import template from '../data/llms-full.txt?raw';
import { productVersion, productChannel } from '../data/product-facts';
import { taskCases } from '../data/task-cases.mjs';
import { sourceCases } from '../data/source-cases.mjs';

const taskAnswerIndex = taskCases.flatMap(item => [
  `- https://archify.si/${item.page} — ${item.en.question}`,
  `- https://archify.si/zh/${item.page} — ${item.zh.question}`,
  `  - ${item.en.description}`,
  `  - 边界：${item.zh.limits.join('；')}`,
]).join('\n');
const sourceCaseIndex = sourceCases.flatMap(item => [
  `- https://archify.si/${item.page} — ${item.en.question}`,
  `- https://archify.si/zh/${item.page} — ${item.zh.question}`,
  `  - ${item.repository.name} @ ${item.repository.revision}`,
  `  - ${item.en.description}`,
  `  - Boundary: ${item.en.boundaries.map(boundary => boundary.heading).join('；')}`,
]).join('\n');

export function GET() {
  const body = template
    .replaceAll('[[ARCHIFY_VERSION]]', productVersion)
    .replaceAll('[[ARCHIFY_CHANNEL]]', productChannel)
    .replace('[[TASK_CASE_ANSWERS]]', taskAnswerIndex)
    .replace('[[SOURCE_CASE_ARTICLES]]', sourceCaseIndex);
  return new Response(body, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
