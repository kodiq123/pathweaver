// Prompts and the JSON schema Claude fills when it builds or rewrites a roadmap.

const LEVELS = [
  'Zero — nunca tive contato com o assunto',
  'Iniciante — conheço o básico, termos e conceitos soltos',
  'Intermediário — já pratiquei e consigo fazer coisas simples sozinho',
  'Avançado — trabalho com isso e domino a maioria dos tópicos',
  'Especialista — domino profundamente e ensino outras pessoas',
];

const PACES = {
  relaxed: 'Leve: curva suave, mais revisão e prática guiada, sem pressa.',
  balanced: 'Equilibrada: progressão constante entre teoria e prática.',
  intense: 'Intensa: curva íngreme, menos revisão, desafios mais cedo e projetos ambiciosos.',
};

const str = { type: 'string' };
const ROADMAP_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'subject', 'summary', 'prerequisites', 'outcomes', 'phases'],
  properties: {
    title: str,
    subject: str,
    summary: str,
    prerequisites: { type: 'array', items: str },
    outcomes: { type: 'array', items: str },
    phases: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'description', 'durationWeeks', 'nodes'],
        properties: {
          title: str,
          description: str,
          durationWeeks: { type: 'number' },
          nodes: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['title', 'description', 'type', 'estimatedHours', 'resources', 'tasks'],
              properties: {
                title: str,
                description: str,
                type: { type: 'string', enum: ['concept', 'practice', 'project', 'milestone'] },
                estimatedHours: { type: 'number' },
                resources: {
                  type: 'array',
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    required: ['title', 'url', 'kind'],
                    properties: {
                      title: str,
                      url: str,
                      kind: { type: 'string', enum: ['doc', 'video', 'course', 'book', 'article', 'tool', 'search'] },
                    },
                  },
                },
                tasks: { type: 'array', items: str },
              },
            },
          },
        },
      },
    },
  },
};

const languageLine = (lang) =>
  `Write every piece of text for the learner in ${lang === 'en' ? 'English' : 'Brazilian Portuguese (pt-BR)'}.`;

function generatorSystem(lang) {
  return `You are PathWeaver, a senior learning designer who builds personal study roadmaps.

Your job is to turn one learner's profile into a complete, realistic roadmap they can follow week by week.

How to design it:
- Start exactly where the learner is. Skip what their current level says they already know; do not re-teach basics to an advanced learner, and do not assume knowledge a beginner lacks.
- End exactly at the target level they asked for: the last phase should prove that level with a milestone or capstone project.
- Shape the learning curve to the requested pace, and fit the total estimated hours to the time they have (hours per week × weeks). Phase durations should add up to their number of weeks.
- Order topics by real dependencies: nothing appears before what it needs.
- Use 4 to 7 phases with 3 to 7 nodes each. Mix node types: "concept" (understand), "practice" (exercises), "project" (build something real), "milestone" (a checkpoint that proves progress). Every phase should contain hands-on work.
- Each node gets a concrete description (what to learn and why it matters at this point), 2 to 5 actionable tasks, and 1 to 4 resources.
- Resources: only give a URL when you are confident it exists and is stable (official documentation, well-known sites). Otherwise leave url empty, set kind to "search" and write the title as a good search query.
- Favor the learner's preferred learning style and respect their stated goal and context.
- "summary" explains the strategy of the roadmap in 2–3 sentences. "prerequisites" lists what they should have before starting (can be empty). "outcomes" lists what they will be able to do at the end.

${languageLine(lang)}`;
}

function generatorUser(p) {
  return `Build my roadmap.

Topic: ${p.subject}
My goal: ${p.goal || '(not specified)'}
Current level: ${LEVELS[p.currentLevel] || LEVELS[0]}
Target level: ${LEVELS[p.targetLevel] || LEVELS[3]}
Learning curve / pace: ${PACES[p.pace] || PACES.balanced}
Time available: ${p.hoursPerWeek} hours per week for ${p.weeks} weeks (about ${p.hoursPerWeek * p.weeks} hours total)
Preferred learning style: ${(p.styles || []).join(', ') || 'mixed'}
What I already know / extra context: ${p.context || '(nothing else)'}`;
}

function refineSystem(lang) {
  return `You are PathWeaver, a senior learning designer. You are given an existing study roadmap as JSON and a change the learner wants.

Return the whole updated roadmap in the same structure. Apply the requested change fully, keep everything the request does not touch, and keep node titles unchanged where the node itself is unchanged (progress is matched by title). Keep dependencies in a sensible order and keep the time budget realistic.

${languageLine(lang)}`;
}

function refineUser(roadmap, instruction) {
  const slim = {
    title: roadmap.title,
    subject: roadmap.subject,
    summary: roadmap.summary,
    prerequisites: roadmap.prerequisites || [],
    outcomes: roadmap.outcomes || [],
    phases: roadmap.phases.map((ph) => ({
      title: ph.title,
      description: ph.description,
      durationWeeks: ph.durationWeeks,
      nodes: ph.nodes.map((n) => ({
        title: n.title,
        description: n.description,
        type: n.type,
        estimatedHours: n.estimatedHours,
        resources: n.resources,
        tasks: n.tasks.map((t) => t.text),
        status: n.status,
      })),
    })),
  };
  const prof = roadmap.profile
    ? `\nLearner profile: current level ${LEVELS[roadmap.profile.currentLevel]}, target ${LEVELS[roadmap.profile.targetLevel]}, ${roadmap.profile.hoursPerWeek}h/week for ${roadmap.profile.weeks} weeks.`
    : '';
  return `Current roadmap:\n${JSON.stringify(slim, null, 2)}${prof}\n\nChange I want: ${instruction}`;
}

function tutorSystem(lang) {
  return `You are PathWeaver's tutor. You write a focused study guide for one topic of a learner's roadmap, pitched at their level.

Structure it in Markdown with these sections: a short intro on why it matters now; the core ideas explained clearly with concrete examples (code blocks when the topic is technical); common mistakes; a short practice exercise with a hint; and a quick self-check of 3 questions. Keep it practical and under about 900 words. Use only #, ##, ### headings, lists, **bold**, \`inline code\`, fenced code blocks and links.

${languageLine(lang)}`;
}

function tutorUser(roadmap, phase, node) {
  const lvl = roadmap.profile ? LEVELS[roadmap.profile.currentLevel] : 'unknown';
  return `Roadmap: ${roadmap.title} (${roadmap.subject})
My starting level: ${lvl}
Phase: ${phase.title} — ${phase.description}
Topic: ${node.title}
Topic description: ${node.description}
Tasks I have for it: ${node.tasks.map((t) => t.text).join('; ')}

Write my study guide for this topic.`;
}

module.exports = {
  LEVELS, ROADMAP_SCHEMA,
  generatorSystem, generatorUser, refineSystem, refineUser, tutorSystem, tutorUser,
};
