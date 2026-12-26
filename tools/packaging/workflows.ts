interface Step {
  readonly uses?: string;
  readonly run?: string;
  readonly with?: Readonly<Record<string, unknown>>;
  readonly env?: Readonly<Record<string, unknown>>;
}

interface Job {
  readonly needs?: string | readonly string[];
  readonly environment?: { readonly name?: string };
  readonly steps?: readonly Step[];
}

export interface Workflow {
  readonly jobs: Readonly<Record<string, Job>>;
}

type Rule = readonly [holds: boolean, problem: string];

function mentions(value: unknown, text: string): boolean {
  return JSON.stringify(value).includes(text);
}

function publishRules({ jobs }: Workflow): readonly Rule[] {
  const { stage = {}, ...others } = jobs;
  const steps = Object.values(jobs).flatMap((job) => job.steps ?? []);
  const checkouts = steps.filter(({ uses }) => uses?.startsWith('actions/checkout@'));
  const needed = [stage.needs ?? []].flat().flatMap((name) => jobs[name]?.steps ?? []);
  const publish = stage.steps?.find(({ run }) => run?.includes('changeset publish'));
  const runsBeforeStage = (command: string): boolean =>
    needed.some(({ run }) => run?.includes(command));

  return [
    [stage.environment?.name === 'npm-release', 'job "stage" has to run in the environment npm-release'],
    [!mentions(others, 'NPM_TOKEN'), 'only the job "stage" may read NPM_TOKEN'],
    [runsBeforeStage('git merge-base --is-ancestor'), 'check that the tag is on main first'],
    [runsBeforeStage('changeset pack'), 'pack in a job without the npm token'],
    [publish?.run?.includes('--from-pack-dir') ?? false, 'publish the tarballs that were packed'],
    [publish?.run?.includes('--stage') ?? false, 'publish with --stage, so that a person approves it'],
    [publish?.env?.['PNPM_CONFIG_PROVENANCE'] === 'true', 'publish with provenance'],
    [
      checkouts.every((step) => step.with?.['persist-credentials'] === false),
      'every checkout needs persist-credentials: false',
    ],
    [
      steps.every((step) => step.with?.['registry-url'] === undefined),
      'registry-url writes a token into .npmrc, which turns off trusted publishing',
    ],
  ];
}

/** What a stolen or careless workflow could publish to npm depends on these rules. */
export function findWorkflowProblems(file: string, workflow: Workflow): string[] {
  const rules: readonly Rule[] = [
    [!mentions(workflow, 'NODE_AUTH_TOKEN'), 'NODE_AUTH_TOKEN turns off trusted publishing'],
    ...(file === 'publish.yml'
      ? publishRules(workflow)
      : [[!mentions(workflow, 'NPM_TOKEN'), 'only publish.yml may read NPM_TOKEN'] as const]),
  ];
  return rules.filter(([holds]) => !holds).map(([, problem]) => `${file}: ${problem}`);
}
