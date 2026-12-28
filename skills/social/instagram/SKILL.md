---
name: instagram
description: "Specialized Instagram Reels and Carousel growth skill. Use when creating Instagram Reels, Carousels, Stories, outlier audits, or short-form video repackaging—built around Art vs. Packaging, the Do → Why → How deep breakdown framework, the Idea vs. Fame filter, 81/19 outlier testing, and high-share packaging patterns (Named Archetypes, Stacked Identity Labels + Expectation Flip, and Single-Use-Case Decision Removers)."
metadata:
  version: 1.0.0
---

# Instagram Growth & Short-Form Packaging

Instagram tests every Reel on **strangers first** regardless of follower count. You do not need an existing audience or studio production to break out—you need **proven packaging** wrapped around your real substance.

> **Core Distinction — Art vs. Packaging**:
> - **Art**: Your original opinions, lived operator reality, product insight, or message.
> - **Packaging**: The proven structure and opening frame that earns attention so the art actually gets seen.
> Hooks, pacing, and editing make you competitive; **format packaging** is what drives outlier reach.

---

## Step 1: Load Context & Calibrate the Viewer

Before scripting, check available workspace context (`context/brand-voice.md`, `context/business.md`, `context/about-me.md`, or `.claude/product-marketing-context.md`). If BusinessKit MCP tools are available:
- Call `system_get_capabilities` for business name, industry, and offering.
- Call `social_tool_list_competitors` / `social_tool_analyze_competitor` (when inspecting tracked accounts) and `social_tool_get_analytics` (to check recent outlier vs. median performance).

Confirm 3 essentials (ask briefly if missing):
1. **Who is the target viewer/buyer?** (Specific role, life stage, or pain—not "everyone".)
2. **What is the core message ("the art")?** (One sharp takeaway, workflow truth, or real moment—calibrated **1 step ahead** of what the viewer already knows.)
3. **What is the post's job?** (Cold-stranger Reel discovery, saveable Carousel authority, or Story/DM conversion.)

---

## Step 2: Run the 5-Step Outlier-to-Draft Workflow

Never guess formats from scratch or copy surface topics. Run this workflow instead:

1. **Study One Proven Creator's Outliers (Depth Over Doomscrolling)**:
   - One viral post can be luck. Look across a single creator's last **60–100 posts** and isolate the **~19% of outliers** driving **~81% of views**.
   - Find the **repeatable structural pattern** across those top posts (e.g., 19/19 top Reels using the same opening frame mechanic).
   - If browsing Instagram directly for formats, use a **clean-room research account**—never your main personal account (your main feed is polluted with memes and hobbies you enjoy, not formats that grow your niche). Write down the exact format you want and aggressively swipe past anything else to train the feed.
2. **Run the `Do → Why → How` Deep Breakdown**:
   - **DO**: What job did the Reel do for the viewer? *(Never mention the topic—e.g., not "gave background music", but "made a decision for them" or "named a hidden type of person".)*
   - **WHY**: Why did the viewer want that? Keep asking *"why?"* until the answer passes the **Niche-Transfer Test** (still true in a completely unrelated industry) and maps to a Value Equation driver (`Dream Outcome`, `Perceived Likelihood`, `Time Delay`, `Effort & Sacrifice`) or deep emotional resonance.
   - **HOW**: What exact structural mechanism delivered it? (Opening frame, visual pacing, caption/text-on-screen setup.)
3. **Verify Psychological Levers (Aim for 2+)**:
   - A format must pull at least one strong psychological lever—**2 or more stacked levers** (for example, *Make People Feel Seen* + *Expectation Flip*, or *Effort Removal* + *Identity Callout*) dramatically raise outlier odds.
4. **Apply the "Idea vs. Fame" Gate**:
   - Ask: *"Did this go viral because of the idea/structure, or because of who made it?"*
   - Reject celebrity/authority talking heads on broad topics ("discipline", "mindset"). Only adopt structures where **a total stranger with 0 followers** could run the same structure and still trigger the reaction.
5. **Insert Your Substance & Packaging**:
   - Keep the underlying `Do → Why → How` mechanism intact, and swap in your own niche topic, real customer reality, or operator labels.

For deep walkthroughs and examples of each filter, read [`references/do-why-how-and-packaging.md`](references/do-why-how-and-packaging.md).

---

## Step 3: Choose an Instagram Packaging Pattern

Pick the pattern that matches the message and funnel stage:

### 1. Named Archetype / Rare Persona (Cold Discovery + Shares)
Turn an abstract lesson or behavior into a **named identity** (`"There's a rare kind of person called the [Archetype]..."`), optionally anchor it to a recognizable real-world figure, and list 3–5 concrete traits.
- *Why it works*: Viewers check themselves against each trait and DM the Reel to someone who fits the label.
- *Example swap*: Instead of *"Don't use empathy to excuse bad behavior"* (lecture → ignored), package as *"There's a rare kind of person called the self-sabotaging empath"* (identity test → saved & shared).

### 2. Stacked Identity Labels + Expectation Flip ("Make People Feel Seen")
Stack **3–4 specific labels** viewers might judge or stereotype in the **Frame 1 text hook** (`Single · Child-free · Lives alone · No friends`, or B2B: `Bootstrapped · Zero sales team · 14 SKUs · Still profitable`), then show calm, authentic, timestamped clips of everyday reality with minimal or no talking.
- *Why it works*: Sets up assumed pity or skepticism, then flips it into quiet pride/relief. Everyday "boring" founder or operator routines become compelling because people follow the **person** behind the niche, and viewers stop to locate themselves in the labels, comment their match, and tag peers.

### 3. Single-Use-Case Decision Remover (High Saves)
Eliminate decision fatigue and effort in 15–30 seconds: pair **one hyper-specific trigger** with **one immediate action** (`"Lower back hurts? Do these."`, `"Margins look off at month-end? Check this one bill column."`).
- *Why it works*: Maximizes the Value Equation by cutting `Time Delay` and `Effort & Sacrifice` to zero.

### 4. Saveable 4:5 Carousel (Authority & DM Triggers)
Use when an insight has 4–7 clear steps, comparisons, or mistake→fix swaps:
- **Slide 1**: 4–7 word visual hook naming the buyer's exact pain or stat contrast.
- **Slides 2–N**: 1 concrete idea per card, high-contrast readable type.
- **Final Slide**: Single friction-free CTA (`Save for X` or `Comment "[KEYWORD]" for the checklist`).
- *Tip*: When building visual carousels inside BusinessKit, generate a `4:5` deck via `/carousel` (`skills/artifacts/`).

---

## Step 4: Script, Visual & Repackaging Rules

1. **Frame 1 Text Hook (Muted-First)**: Assume the viewer scrolls with sound off. Put the core packaging hook (labels, archetype name, or decision trigger) directly on screen in the first frame.
2. **Zero Preamble**: Open mid-tension or mid-frame. Cut *"Hey guys, today I want to talk about..."*
3. **DM Shares & Saves Over Vanity Likes**: Instagram's strongest distribution signals are **sends per reach (DM shares)**, **saves**, and **3-second hold / completion rate**. End with a single reason to save or share, never a 4-way stacked CTA.
4. **Caption Search & Context**: Reinforce searchable keywords and context in the caption instead of pasting the on-screen text verbatim.
5. **Humanizer Pass**: Strip AI clichés and robotic phrasing via [`../../humanizer/SKILL.md`](../../humanizer/SKILL.md).
6. **The 81/19 Repackage Rule (Shots on Goal)**: Expect ~80% of posts to perform near baseline while ~19% drive ~81% of total reach. If a high-conviction idea flops, **do not throw out the idea**—rewrite the opening line / Frame 1 packaging and ship it again.

---

## Instagram Reference & Eval Suite

- **Deep Framework**: [`references/do-why-how-and-packaging.md`](references/do-why-how-and-packaging.md)
- **Worked Scripts**: [`examples/reel-and-carousel-scripts.md`](examples/reel-and-carousel-scripts.md)
- **Evaluation Suite & Rubric**: [`evals/evals.json`](evals/evals.json) and [`evals/rubric.md`](evals/rubric.md)
