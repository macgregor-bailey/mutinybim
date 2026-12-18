export const REFERENCE_INDEX_LIMIT = 7000;

/** A few examples across trades, shown with their titles in the index. Every
 * other example is reached by search, by name or from a recipe or stage. */
export const FEATURED_EXAMPLES = [
  "small-office", "rooftop-unit", "plumbing-riser", "electrical-room",
  "mechanical-details", "wall-junctions", "concrete-foundation-design", "civil-site",
] as const;

/** The index's pointer to the example catalog. Its size does not grow with the
 * catalog: it carries the count, how to open or find an example, and the
 * featured few. Full titles, topics and source stay with search and lookup. */
export function exampleIndex(
  examples: readonly { readonly name: string; readonly title: string }[],
  featured: readonly string[] = FEATURED_EXAMPLES,
) {
  const titles = new Map(examples.map(({ name, title }) => [name, title]));
  return {
    count: examples.length,
    open: '{example:"<name>"} gives source; an unknown name lists every name',
    find: '{search:"<words>"} matches titles and topics',
    featured: featured.flatMap((name) => {
      const title = titles.get(name);
      if (title === undefined) return [];
      return [name.replaceAll("-", " ").toLowerCase() === title.toLowerCase() ? name : `${name}: ${title}`];
    }),
  };
}

/** Shorten hints only when the whole index would reach the limit. */
export function fitReferenceIndex<T>(index: T, compactHints?: (index: T) => T, limit = REFERENCE_INDEX_LIMIT): T {
  return JSON.stringify(index).length < limit || !compactHints ? index : compactHints(index);
}

/** The tasks map holds topic lookup strings. A value may be the recipe's name
 * or its exact task alias. Looking up either returns the canonical name and
 * complete recipe. Prefer redundant phrases first, then other multi-word
 * topics. Use single words only after exhausting those options. Never
 * replace a title unless the topic resolver confirms it reads the same recipe. */
export function compactTaskHints<T extends { tasks: Record<string, string> }>(
  index: T, resolvesTo: (task: string) => string | undefined, limit = REFERENCE_INDEX_LIMIT,
  mode: "redundant" | "all" = "all",
): T {
  let needed = JSON.stringify(index).length - limit + 1;
  if (needed <= 0) return index;
  const tasks = { ...index.tasks };
  const hints = Object.entries(tasks).flatMap(([task, name]) => {
    const saving = JSON.stringify(name).length - JSON.stringify(task).length;
    const words = task.toLowerCase().split(/\s+/);
    if (saving <= 0) return [];
    const title = name.toLowerCase();
    let from = 0;
    const repeated = words.every((word) => {
      const at = title.indexOf(word, from);
      from = at + word.length;
      return at >= 0;
    });
    const priority = words.length < 2 ? 2 : repeated ? 0 : 1;
    if (mode === "redundant" && priority !== 0) return [];
    return [{ task, name, saving, priority }];
  }).sort((a, b) => a.priority - b.priority || b.saving - a.saving);
  for (const { task, name, saving } of hints) {
    if (needed <= 0) break;
    if (resolvesTo(task) !== name) continue;
    tasks[task] = task;
    needed -= saving;
  }
  return { ...index, tasks };
}

/** Spend remaining space on whole
 * namespace hints. Always retain each namespace and every top-level lookup. */
export function compactNamespaceHints<T extends { kit: string[] }>(
  index: T, keys: readonly string[], limit = REFERENCE_INDEX_LIMIT,
): T {
  if (JSON.stringify(index).length < limit) return index;
  const kit = index.kit.map((line, i) => keys[i] || line);
  let space = limit - 1 - JSON.stringify({ ...index, kit }).length;
  for (const [i, line] of index.kit.entries()) {
    const extra = JSON.stringify(line).length - JSON.stringify(kit[i]).length;
    if (extra > space) continue;
    kit[i] = line;
    space -= extra;
  }
  return { ...index, kit };
}

type RecipeTopics = readonly { readonly name: string; readonly task: string; readonly topics: readonly string[] }[];

/** A task key can already say everything in its value. Use an authored
 * topic for the lookup in that case, then as a last resort for distinct
 * names. Never infer a topic by truncating text: tags can collide with
 * other recipes, commands or functions. */
function compactRecipeTopics<T extends { tasks: Record<string, string> }>(
  index: T, recipes: RecipeTopics, resolvesTo: (topic: string) => string | undefined, limit: number, repeatedOnly: boolean,
): T {
  let needed = JSON.stringify(index).length - limit + 1;
  if (needed <= 0 || !recipes.length) return index;
  const tasks = { ...index.tasks };
  // Like the task index, take the last recipe for each shared task.
  const byTask = new Map(recipes.map((recipe) => [recipe.task, recipe]));
  const hints = Object.entries(tasks).flatMap(([task, current]) => {
    const recipe = byTask.get(task);
    if (!recipe || (repeatedOnly && current.toLowerCase() !== task.toLowerCase())) return [];
    const size = JSON.stringify(current).length;
    return recipe.topics.flatMap((topic) => {
      const saving = size - JSON.stringify(topic).length;
      return saving > 0 ? [{ task, current, topic, saving, name: recipe.name }] : [];
    });
  }).sort((a, b) => b.saving - a.saving);
  for (const { task, current, topic, saving, name } of hints) {
    if (needed <= 0) break;
    if (tasks[task] !== current || resolvesTo(topic) !== name) continue;
    tasks[task] = topic;
    needed -= saving;
  }
  return { ...index, tasks };
}

/** Repeated words are cheap to omit. Preserve distinct recipe descriptions
 * ahead of namespace examples, which are available by namespace lookup.
 * Use other verified aliases only if the short namespace list still overflows. */
export function compactReferenceHints<T extends { kit: string[]; tasks: Record<string, string> }>(
  index: T, keys: readonly string[], resolvesTo: (task: string) => string | undefined, limit = REFERENCE_INDEX_LIMIT,
  recipes: RecipeTopics = [],
): T {
  const concise = compactRecipeTopics(compactTaskHints(index, resolvesTo, limit, "redundant"), recipes, resolvesTo, limit, true);
  const short = compactNamespaceHints(concise, keys, limit);
  return compactRecipeTopics(compactTaskHints(short, resolvesTo, limit), recipes, resolvesTo, limit, false);
}
