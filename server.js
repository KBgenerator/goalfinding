
import express from "express";
import OpenAI from "openai";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

// Allow the GitHub Pages website to communicate with Render
app.use((req, res, next) => {
  res.setHeader(
    "Access-Control-Allow-Origin",
    "https://kbgenerator.github.io"
  );

  res.setHeader(
    "Access-Control-Allow-Methods",
    "GET, POST, OPTIONS"
  );

  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type"
  );

  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }

  next();
});

app.use(express.json({ limit: "20kb" }));
app.use(express.static(__dirname));

/* CHECK THAT THE AI GENERATED A USEFUL, DISTINCT PLAN */
function validatePlan(plan, expectedWeeks) {
  if (!plan || !Array.isArray(plan.weeks)) {
    return false;
  }

  if (plan.weeks.length !== expectedWeeks) {
    return false;
  }

  const titles = plan.weeks.map(week =>
    String(week.title || "").toLowerCase().trim()
  );

  if (titles.some(title => !title)) return false;
  if (new Set(titles).size !== expectedWeeks) return false;

  return plan.weeks.every((week, index) => {
    return (
      week.week === index + 1 &&
      typeof week.objective === "string" &&
      typeof week.lesson === "string" &&
      typeof week.example === "string" &&
      Array.isArray(week.tasks) &&
      week.tasks.length >= 2 &&
      week.tasks.every(task => typeof task === "string" && task.trim()) &&
      typeof week.exercise === "string" &&
      typeof week.checkQuestion === "string"
    );
  });
}

/* ASK AI TO BUILD A GOAL-SPECIFIC CURRICULUM */
async function createPlan(input, retry = false) {
  const {
    goal,
    category,
    level,
    totalWeeks,
    hoursPerWeek
  } = input;

  const prompt = `
You are the curriculum designer for GoalFinding.

Create a genuinely personalized learning roadmap.

USER INFORMATION:
Exact goal: ${goal}
Category: ${category}
Current level: ${level}
Timeline: ${totalWeeks} weeks
Available weekly hours: ${hoursPerWeek}

IMPORTANT RULES:

1. Understand the exact goal before creating the curriculum.
2. Do NOT use a generic curriculum based only on the category.
3. Identify the specific knowledge, skills and steps required
   to achieve THIS exact goal.
4. Build the learning sequence in the correct prerequisite order.
5. Every week must have its own distinct learning objective.
6. Every week must build on the previous weeks.
7. Do not repeat titles, lessons, examples, exercises or tasks.
8. Do not fill extra weeks with generic revision or filler.
9. Do not use the same 12-week curriculum for longer timelines.
10. Divide the entire timeline into meaningful stages, then
    create different weekly work for every week.
11. Make the workload realistic for the available hours.
12. Teach inside GoalFinding. Do not recommend external websites,
    courses, videos, books or links.
13. Do not assume the user already knows something unless their
    selected level supports that assumption.

LEVEL RULES:

BEGINNER:
Start with essential foundations. Explain new concepts simply.
Build skills gradually from zero.

INTERMEDIATE:
Do not waste weeks teaching basic concepts the user should know.
Use practical tasks to identify gaps, then focus on application
and more difficult skills.

ADVANCED:
Focus on mastery, complex applications, refinement and
high-quality independent work. Avoid beginner material.

WEEKLY CONTENT:
Each week must contain:
- A unique title.
- A specific objective connected to the exact goal.
- A lesson that actually teaches the week's topic.
- A concrete example related to the user's goal.
- At least 2 specific tasks.
- One practical exercise.
- One question that checks understanding.

The lesson must contain useful teaching content, not just
instructions to go and study something.

${retry ? `
IMPORTANT: Your previous attempt failed validation.
Create a completely revised plan with exactly ${totalWeeks}
different weeks. Check every week for repeated or generic content.
` : ""}

Return JSON only in this exact structure:

{
  "goalAnalysis": "Explain the specific skills needed for this goal.",
  "finalOutcome": "Describe what the user should be able to achieve.",
  "weeks": [
    {
      "week": 1,
      "title": "Unique title",
      "objective": "Specific objective",
      "lesson": "Actual teaching content",
      "example": "Relevant worked example",
      "tasks": ["Specific task 1", "Specific task 2"],
      "exercise": "Practical exercise",
      "checkQuestion": "Understanding question"
    }
  ]
}

There must be exactly ${totalWeeks} weeks.
Number them consecutively from 1 to ${totalWeeks}.
`;

  const response = await openai.responses.create({
    model: process.env.OPENAI_MODEL,
    input: prompt,
    text: {
      format: {
        type: "json_object"
      }
    },
    max_output_tokens: 16000
  });

  if (!response.output_text) {
    throw new Error("The AI did not return a plan.");
  }

  let plan;

  try {
    plan = JSON.parse(response.output_text);
  } catch {
    throw new Error("The AI returned an invalid plan format.");
  }

  if (!validatePlan(plan, totalWeeks)) {
    if (!retry) {
      return createPlan(input, true);
    }

    throw new Error(
      "The AI could not create a sufficiently complete, distinct plan. Please try again."
    );
  }

  return plan;
}

/* API ENDPOINT */
app.post("/api/plan", async (req, res) => {
  try {
    const {
      goal,
      category,
      level,
      timeframe,
      hoursPerWeek,
      totalWeeks
    } = req.body;

    const allowedCategories = [
      "language",
      "coding",
      "design",
      "business",
      "study",
      "project",
      "other"
    ];

    const allowedLevels = [
      "beginner",
      "intermediate",
      "advanced"
    ];

    const allowedTimelines = [
      "1",
      "3",
      "6",
      "12",
      "flexible"
    ];

    const allowedHours = ["2", "5", "10", "15"];

    const expectedWeeks = timeframe === "flexible"
      ? 12
      : Math.round(Number(timeframe) * 52 / 12);

    if (
      typeof goal !== "string" ||
      !goal.trim() ||
      goal.length > 500 ||
      !allowedCategories.includes(category) ||
      !allowedLevels.includes(level) ||
      !allowedTimelines.includes(timeframe) ||
      !allowedHours.includes(String(hoursPerWeek)) ||
      totalWeeks !== expectedWeeks
    ) {
      return res.status(400).json({
        error: "Please check your goal and selections."
      });
    }

    const plan = await createPlan({
      goal: goal.trim(),
      category,
      level,
      totalWeeks: expectedWeeks,
      hoursPerWeek: String(hoursPerWeek)
    });

    res.json(plan);

  } catch (error) {
    console.error("Plan generation error:", error.message);

    res.status(500).json({
      error: error.message || "Could not generate your roadmap."
    });
  }
});

app.listen(PORT, () => {
  console.log(`GoalFinding is running at http://localhost:${PORT}`);
});
