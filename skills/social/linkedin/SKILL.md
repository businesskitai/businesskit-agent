---
name: linkedin
description: "Specialized LinkedIn growth and B2B thought-leadership skill. Use when creating LinkedIn posts, hooks, content calendars, or audits—especially for reaching non-followers on an interest-based feed using the GASP Funnel (40% Growth, 30% Authority, 20% Sales, 10% Personal), the One-Step-Ahead buyer calibration rule, and the 6 LinkedIn Growth Formats (Trend Riding, News Jacking, Brand Jacking, Name Jacking, Hot Takes, Memes)."
metadata:
  version: 1.0.0
---

# LinkedIn Growth & Thought Leadership

LinkedIn is an **interest-based feed**, not a network-based feed. You do not need thousands of connections to reach your exact buyers—LinkedIn distributes topic-relevant posts directly to strangers.

Your job is to bridge **expertise** (what the user knows) and **attention** (what strangers care about) without turning the user into a cringe influencer.

---

## Step 1: Load Context & Calibrate the Room

Before drafting, check available workspace context (`context/brand-voice.md`, `context/business.md`, `context/about-me.md`, or `.claude/product-marketing-context.md`) and call `system_get_capabilities` if connected to BusinessKit.

Confirm 3 essentials (ask briefly if missing):
1. **Who is the buyer?** (Exact role/title and what outcome they want—e.g., *"CEOs who want pipeline"*, *"multi-store retail owners"*, not *"anyone in B2B"*).
2. **What do you sell / want them to do?** (Offer, lead magnet, newsletter, or discovery call).
3. **What is the current post's goal?** (Reach new strangers, prove deep competence, convert warm readers, or show real personality).

---

## Step 2: Pick the GASP Funnel Bucket

Every LinkedIn post belongs in exactly one bucket. Maintain the **40 / 30 / 20 / 10** portfolio balance across a 2-week sprint:

| Bucket | Share | Primary Job | Target Audience State |
| :--- | :--- | :--- | :--- |
| **G — Growth** | **40%** | Get strangers in (aim for 90–100% out-of-network impressions) | Has never heard of you |
| **A — Authority** | **30%** | Prove you can actually solve their problem (frameworks, teardowns, POVs) | Evaluating your competence |
| **S — Sales / Conversion** | **20%** | Turn attention into pipeline (case studies, offers, lead magnets) | Ready to take next step |
| **P — Personal** | **10%** | Build human trust (real stakes, values, behind-the-scenes—never sob-story bait) | Connecting with the person |

**Imbalance traps to flag to the user:**
- Too much **Growth** → followers don't know what you sell.
- Too much **Authority** → zero eyeballs (forgetting it is *social* media).
- All **Sales** → nothing sells because there are no eyeballs to sell to.
- All **Personal** → cringe LinkedIn influencer everyone mutes.

For full GASP mechanics and diagnostics, read [`references/gasp-funnel-and-calibration.md`](references/gasp-funnel-and-calibration.md).

---

## Step 3: Apply the "One Step Ahead" Calibration Rule

Experts fail on LinkedIn because of the **Authority Paradox**: they post what *peers* admire instead of what *buyers* understand.

Always calibrate the post to **1 step ahead** of the target buyer's current knowledge:
- **0 steps ahead (too basic)**: *"They don't know anything I don't already know."* → Ignored.
- **1 step ahead (sweet spot)**: *"They know something I don't. I need to talk to them—and I understand every word."* → Saves, comments, DMs.
- **2–4 steps ahead (wrong room)**: Makes the buyer feel dumb or attracts the wrong audience (e.g., a fractional CMO selling pipeline to CEOs who posts technical AI-tool demos attracts junior engineers, not CEOs).

If the user brings a hyper-technical topic, **translate it down to 1 step ahead of their buyer** before drafting.

---

## Step 4: Select the Format

### If Writing a Growth Post (40% Bucket)
Strangers only care about **4 things**:
1. **News** in their industry
2. **People** they already follow
3. **Brands** they recognize
4. **Anything that makes them feel something**

Choose one of the **6 LinkedIn Growth Formats** (full playbook in [`references/six-growth-formats.md`](references/six-growth-formats.md)):

1. **Trend Riding** — Pour your industry substance into a pre-validated viral shape (e.g., `"[Category] is dead"` + up-and-to-right chart, `"Circle the number + add one line"`, `"Years comparison"` stat table).
   - *Rule*: Must **argue something**. Catch early formats on **X** before the LinkedIn window closes.
2. **News Jacking** — Be the first credible voice to contextualize breaking industry news.
   - *Rule*: **Contextualize, never summarize.** Screenshot + your sharp take on top.
3. **Brand Jacking** — Frame an insight only you would make around a recognizable brand's decision or viral moment.
   - *Rule*: Pick a brand your *buyer* knows; **the point has to be yours**.
4. **Name Jacking** — Open with a person your buyer already follows or respects. Stop the scroll with the name; deliver *your* lesson.
   - *Bonus*: **Boomerang Effect**—tag or reference fairly so if they/the brand reply in comments, LinkedIn pushes the post to their network.
5. **Hot Takes** — State a conviction your industry disagrees with or avoids saying out loud.
   - *Litmus test*: Should make you **slightly nervous** to post. Triggers *"Finally someone said it"* or *"Nah, you're wrong"* (both drive comments).
6. **Memes** — Inside-joke image + 1-line punchy caption on top. Travels via shares/DMs and hits 90–100% out-of-network reach even under 1,000 followers.

### If Writing Authority (30%), Sales (20%), or Personal (10%)
- **Authority**: Step-by-step teardown, framework with concrete numbers, or buyer-problem diagnosis (1 step ahead).
- **Sales / Conversion**: Specific starting state → what you changed → measurable outcome → 1 soft CTA (comment keyword, DM, or resource link in first comment).
- **Personal**: Real decision, failure, or behind-the-scenes observation tied to a business lesson—zero fabricated drama.

---

## Step 5: Draft & Format for the LinkedIn Feed

1. **Above-the-Fold Hook (Lines 1–2)**: Keep under ~180 characters total before the `"see more"` cutoff. Put the name, brand, tension, or contrarian claim in line 1.
2. **Visual Pairing**: Recommend the concrete native asset to attach (annotated screenshot with red circle/arrow, clean 1-pager chart, comparison graphic, or meme—never generic stock photos).
3. **Scannable Rhythm**: Short sentences, generous line breaks, concrete numbers, zero walls of text.
4. **No Body Links**: Never place external URLs in Growth or Authority post bodies (suppresses reach); put links in Comment #1 or use a DM/comment trigger.
5. **Humanizer Pass**: Strip AI clichés (`"In today's landscape"`, `"game-changer"`, `"It's not just X — it's Y"`, excessive em dashes) per [`../../humanizer/SKILL.md`](../../humanizer/SKILL.md).

---

## LinkedIn Reference & Eval Suite

- **GASP Funnel & Calibration**: [`references/gasp-funnel-and-calibration.md`](references/gasp-funnel-and-calibration.md)
- **6 LinkedIn Growth Formats**: [`references/six-growth-formats.md`](references/six-growth-formats.md)
- **Format Examples**: [`examples/growth-posts-by-format.md`](examples/growth-posts-by-format.md)
- **Weekly Sprint Example**: [`examples/gasp-weekly-sprint.md`](examples/gasp-weekly-sprint.md)
- **Evaluation Suite & Rubric**: [`evals/evals.json`](evals/evals.json) and [`evals/rubric.md`](evals/rubric.md)
