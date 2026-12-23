///////////////////////////////////////////////////////////////////////////
// argument-checks.js
//  The automatic checks for Phase 10's pure logic (Build Plan 10.1 to 10.5):
//  argumentModel.js (splitting, snippet verification, merging runs, map
//  budgeting), argumentChecks.js (the free local checks), and the snippet
//  locating of argumentHighlight.js. Each check is { name, ok, detail }.
//
//  Needs a DOM (a browser, or jsdom). Nothing here calls the network.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import {
  splitEssay, essayFromHtml, findSnippet, verifyFindings, sameFinding, mergeRun,
  previousForRequest, fitMapsToBudget, setFindingStatus, normalizeForMatch, MAX_MAP_CHARS
} from "../modules/argumentModel.js";
import { runLocalChecks, findCitations, entryKey } from "../modules/argumentChecks.js";
import { rangeForSnippet } from "../modules/argumentHighlight.js";

const p = (text, attrs = "") => `<p${attrs}>${text}</p>`;
const long = (n, w = "word") => Array(n).fill(w).join(" ");

const finding = (over = {}) => ({
  id: over.id || `f-${Math.random().toString(36).slice(2, 8)}`,
  source: "ai", kind: "logic", title: "A title here", explanation: "Because.", p: 0, snippet: "", questions: ["a?", "b?"], status: "open", ...over
});

function runChecks() {
  const results = [];
  const check = (name, fn) => {
    try {
      const out = fn();
      results.push(out === true || out === undefined ? { name, ok: true } : { name, ok: false, detail: String(out) });
    } catch (err) {
      results.push({ name, ok: false, detail: `threw: ${err && err.message}` });
    }
  };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b) || `expected ${JSON.stringify(b)} but got ${JSON.stringify(a)}`;
  const ids = list => list.map(f => f.id);

  // ================================================================ splitEssay
  const essayHtml = [
    '<p data-role="hdrline" data-generated="true">Jane Doe</p>',
    p("The Cost of Silence"), p("Silence is rarely neutral and carries a cost."), "<p><br></p>",
    p("A second paragraph follows here with more words."),
    p("Works Cited"), p("Adams, Bob. Other. Pub, 1999."), p("Zed, Ann. Book. Pub, 2000.")
  ].join("");
  const essay = essayFromHtml(essayHtml);

  check("splitEssay: generated and empty blocks are skipped, paragraphs numbered from 0", () => same(essay.body.map(b => [b.index, b.text.slice(0, 12)]), [[0, "The Cost of "], [1, "Silence is r"], [2, "A second par"]]));
  check("splitEssay: the reference list is split off by its heading", () => essay.refs.length === 2 && essay.refsHeading.text === "Works Cited" && essay.body.length === 3);
  check("splitEssay: a data-role refsTitle also starts the list", () => {
    const e = essayFromHtml(p("Body text here.") + p("Sources I used", ' data-role="refsTitle"') + p("Entry, A."));
    return e.refs.length === 1 && e.body.length === 1;
  });
  check("splitEssay: no heading means no reference list", () => essayFromHtml(p("One.") + p("Two paragraph words here.")).refs.length === 0 && essayFromHtml(p("One.")).refsHeading === null);
  check("splitEssay: bodyChars counts only the analyzed paragraphs", () => essay.bodyChars === essay.body.reduce((n, b) => n + b.text.length, 0));
  check("splitEssay: a lone 'Works Cited' as the only block is not a list", () => essayFromHtml(p("Works Cited")).refs.length === 0);

  // ================================================================ findSnippet
  const curly = essayFromHtml(p("He said \u201Csilence is golden\u2014or is it?\u201D and left.") + p("Another   paragraph\nwith odd spacing here."));
  check("findSnippet: ignores curly vs straight quotes, dashes, and spacing", () => !!findSnippet(curly, 'said "silence is golden\u2014or is it?" and left') && !!findSnippet(curly, "another paragraph with odd spacing"));
  check("findSnippet: a made-up snippet is not found", () => findSnippet(curly, "silence is never golden at all") === null);
  check("findSnippet: too short to be meaningful", () => findSnippet(curly, "he") === null);
  check("findSnippet: tries the hinted paragraph first, then the others", () => {
    const e = essayFromHtml(p("The phrase appears here twice in the essay text.") + p("The phrase appears here twice in the essay text again."));
    return findSnippet(e, "the phrase appears here twice", 1).index === 1 && findSnippet(e, "the phrase appears here twice", 0).index === 0 && findSnippet(e, "again", 0) === null;
  });
  check("findSnippet: finds a passage after paragraphs were added (wrong hint)", () => findSnippet(essay, "A second paragraph follows here", 0).index === 2);
  check("findSnippet: also searches the reference list", () => findSnippet(essay, "Zed, Ann. Book.").region === "refs");

  // ============================================================ verifyFindings
  check("verifyFindings: a real snippet is kept and p corrected to where it is", () => {
    const r = verifyFindings([{ kind: "logic", title: "T", explanation: "E", p: 0, snippet: "A second paragraph follows", questions: ["a?", "b?"] }], essay);
    return r.findings.length === 1 && r.findings[0].p === 2 && r.findings[0].snippet === "A second paragraph follows" && r.findings[0].status === "open" && r.findings[0].source === "ai";
  });
  check("verifyFindings: a fabricated snippet is blanked, the finding kept as paragraph-only", () => {
    const r = verifyFindings([{ kind: "logic", title: "T", explanation: "E", p: 1, snippet: "words the student never wrote", questions: ["a?", "b?"] }], essay);
    return r.findings.length === 1 && r.findings[0].snippet === "" && r.findings[0].p === 1 && r.blanked === 1;
  });
  check("verifyFindings: no usable snippet and no valid paragraph is dropped", () => {
    const r = verifyFindings([{ kind: "logic", title: "T", explanation: "E", p: 40, snippet: "words the student never wrote", questions: ["a?", "b?"] }], essay);
    return r.findings.length === 0 && r.dropped === 1;
  });
  check("verifyFindings: every kept snippet really is in the essay", () => {
    const r = verifyFindings([
      { kind: "logic", title: "A", explanation: "E", p: 0, snippet: "carries a cost", questions: ["a?", "b?"] },
      { kind: "logic", title: "B", explanation: "E", p: 0, snippet: "invented sentence entirely", questions: ["a?", "b?"] }
    ], essay);
    return r.findings.every(f => !f.snippet || findSnippet(essay, f.snippet)) && r.findings.length === 2;
  });
  check("verifyFindings: every finding gets its own id", () => {
    const r = verifyFindings([1, 2, 3].map(n => ({ kind: "logic", title: `T${n}`, explanation: "E", p: 0, snippet: "", questions: ["a?", "b?"] })), essay);
    return new Set(ids(r.findings)).size === 3;
  });

  // ============================================================ sameFinding / mergeRun
  check("sameFinding: same snippet, different wording", () => sameFinding(finding({ snippet: "the survey proves nothing about cause", title: "Survey overreach" }), finding({ snippet: "The survey proves nothing about cause.", title: "Causation not shown" })));
  check("sameFinding: one snippet inside the other", () => sameFinding(finding({ snippet: "the survey proves nothing" }), finding({ snippet: "everyone knows the survey proves nothing about cause" })));
  check("sameFinding: nearly the same title, same paragraph and kind", () => sameFinding(finding({ title: "Weak evidence for the second claim", p: 3 }), finding({ title: "Weak evidence for second claim", p: 3 })));
  check("sameFinding: two snippets that differ by one word are NOT assumed to be the same problem", () => !sameFinding(finding({ snippet: "first problem sentence appears here", title: "First problem", p: 1 }), finding({ snippet: "second problem sentence appears here", title: "Second matter", p: 2 })));
  check("sameFinding: different problems stay different", () => !sameFinding(finding({ snippet: "uniforms reduce bullying in schools", title: "Counterargument brushed aside", p: 2 }), finding({ snippet: "a survey of four hundred teens", title: "Survey does not show cause", p: 1 })));

  check("mergeRun: a new finding is added as open", () => {
    const m = mergeRun([], [finding({ title: "Brand new problem", snippet: "some real words here" })]);
    return m.findings.length === 1 && m.added === 1 && m.findings[0].status === "open";
  });
  check("mergeRun: a dismissed finding never comes back", () => {
    const prev = [finding({ id: "old", status: "dismissed", snippet: "the survey proves nothing about cause", title: "Survey overreach" })];
    const m = mergeRun(prev, [finding({ snippet: "The survey proves nothing about cause.", title: "Causation isn't shown" })]);
    return m.findings.length === 1 && m.findings[0].status === "dismissed" && m.suppressed === 1 && m.added === 0;
  });
  check("mergeRun: a resolved finding never comes back", () => {
    const prev = [finding({ id: "old", status: "resolved", snippet: "the survey proves nothing about cause" })];
    const m = mergeRun(prev, [finding({ snippet: "the survey proves nothing about cause" })]);
    return m.findings[0].status === "resolved" && m.suppressed === 1 && m.findings.length === 1;
  });
  check("mergeRun: a dismissed paragraph-only finding, reworded, does not come back", () => {
    const prev = [finding({ id: "old", status: "dismissed", snippet: "", p: 3, kind: "logic", title: "Gap in the reasoning here" })];
    const m = mergeRun(prev, [finding({ snippet: "", p: 3, kind: "logic", title: "The argument leaps to its conclusion" })]);
    return m.findings.length === 1 && m.suppressed === 1;
  });
  check("mergeRun: the same paragraph but a different kind is a new finding", () => {
    const prev = [finding({ id: "old", status: "dismissed", snippet: "", p: 3, kind: "logic", title: "Gap in the reasoning here" })];
    const m = mergeRun(prev, [finding({ snippet: "", p: 3, kind: "evidence", title: "Nothing supports this claim" })]);
    return m.findings.length === 2 && m.added === 1;
  });
  check("mergeRun: a paragraph-only match is never used against an OPEN finding", () => {
    const prev = [finding({ id: "open1", status: "open", snippet: "", p: 3, kind: "logic", title: "Gap in the reasoning here" })];
    const m = mergeRun(prev, [finding({ snippet: "", p: 3, kind: "logic", title: "A totally different issue appears" })]);
    return m.added === 1 && m.autoResolved === 1;
  });
  check("mergeRun: two findings that both have snippets are not weakly merged", () => {
    const prev = [finding({ id: "old", status: "dismissed", snippet: "the first sentence of that paragraph here", p: 3, kind: "logic", title: "Gap in the reasoning here" })];
    const m = mergeRun(prev, [finding({ snippet: "a completely different later sentence there", p: 3, kind: "logic", title: "Another unrelated matter entirely" })]);
    return m.added === 1;
  });
  check("mergeRun: an open finding reported again keeps its id and takes the new wording", () => {
    const prev = [finding({ id: "keep", snippet: "the survey proves nothing about cause", title: "Old title wording", explanation: "old" })];
    const m = mergeRun(prev, [finding({ snippet: "the survey proves nothing about cause", title: "New title wording", explanation: "new", p: 4 })]);
    return m.findings.length === 1 && m.findings[0].id === "keep" && m.findings[0].title === "New title wording" && m.findings[0].p === 4 && m.stillOpen === 1;
  });
  check("mergeRun: an open finding no longer reported is marked resolved (complete run)", () => {
    const prev = [finding({ id: "fixed", snippet: "an old problem sentence here" })];
    const m = mergeRun(prev, []);
    return m.findings[0].status === "resolved" && m.findings[0].resolvedBy === "rerun" && m.autoResolved === 1;
  });
  check("mergeRun: an incomplete run assumes nothing is fixed", () => {
    const m = mergeRun([finding({ id: "x", snippet: "an old problem sentence here" })], [], { complete: false });
    return m.findings[0].status === "open" && m.autoResolved === 0;
  });
  check("mergeRun: the list shrinks across runs (3 open, then 1 reported)", () => {
    const a = finding({ id: "a", snippet: "uniforms reduce bullying in many schools", title: "Counterargument brushed aside" });
    const b = finding({ id: "b", snippet: "a survey of four hundred teens in Ohio", title: "Survey does not show cause" });
    const c = finding({ id: "c", snippet: "therefore every school must ban them", title: "Conclusion goes too far" });
    const m = mergeRun([a, b, c], [finding({ snippet: "a survey of four hundred teens in Ohio", title: "Survey does not show cause" })]);
    return m.findings.filter(f => f.status === "open").length === 1 && m.autoResolved === 2;
  });
  check("mergeRun: auto checks are never auto-resolved", () => {
    const m = mergeRun([finding({ id: "auto:x", source: "auto" })], []);
    return m.findings[0].status === "open";
  });

  check("previousForRequest: open first, capped at 15, snippets cut", () => {
    const list = Array.from({ length: 30 }, (_, i) => finding({ id: `f${i}`, title: `Title ${i}`, status: i % 3 === 0 ? "open" : "dismissed", snippet: "s".repeat(300) }));
    const out = previousForRequest(list);
    return out.length === 15 && out[0].status === "open" && out.every(f => f.snippet.length <= 100) && out.filter(f => f.status === "open").length === 10;
  });
  check("setFindingStatus: changes one finding, restoring clears resolvedBy", () => {
    const l = [finding({ id: "a", status: "resolved", resolvedBy: "rerun" }), finding({ id: "b" })];
    const r = setFindingStatus(l, "a", "open");
    return r[0].status === "open" && !("resolvedBy" in r[0]) && r[1].status === "open" && l[0].status === "resolved";
  });

  // ================================================================ fitMapsToBudget
  const mapItem = (n, extra = {}) => ({ p: n % 7, kind: "claim", quote: "q".repeat(140), note: "n".repeat(70), cited: false, ...extra });
  check("fitMapsToBudget: a small map is untouched", () => {
    const items = [mapItem(0), mapItem(1)];
    const r = fitMapsToBudget(items);
    return r.trimmed === false && r.items.length === 2;
  });
  check("fitMapsToBudget: drops notes first", () => {
    const items = Array.from({ length: 50 }, (_, i) => mapItem(i));
    const r = fitMapsToBudget(items, 9500);
    return r.trimmed === true && r.items.length === 50 && r.items.every(i => i.note === "");
  });
  check("fitMapsToBudget: then keeps the most important moves per paragraph", () => {
    const items = [];
    for (let i = 0; i < 70; i++) items.push(mapItem(i, { kind: i === 5 ? "thesis" : (i % 2 ? "evidence" : "claim") }));
    const r = fitMapsToBudget(items, 9500);
    return !!r && r.items.length < 70 && r.items.some(i => i.kind === "thesis");
  });
  check("fitMapsToBudget: an impossible map gives null", () => fitMapsToBudget(Array.from({ length: 400 }, (_, i) => mapItem(i, { p: i })), 9500) === null);

  // ================================================================ local checks
  const run = (html, styleId = "mla", formatted = true) => runLocalChecks(essayFromHtml(html), { styleId, formatted });
  const titles = list => list.map(f => f.title);
  const has = (list, re) => list.some(f => re.test(f.title));
  const refs = (...entries) => p("Works Cited") + entries.map(e => p(e)).join("");

  check("citations: MLA, APA, and Harvard forms are told apart", () => {
    const e = essayFromHtml(p("One (Smith 12). Two (Lee, 2020). Three (Kim & Park, 2019, p. 4). Four (Hall 2018). Five (Smith and Jones 45-47). Six (Ng et al., 2021)."));
    const c = findCitations(e).map(x => x.style).join(",");
    return c === "mla,apa,apa,harvard,mla,apa" || c;
  });
  check("citations: '(Figure 3)' and '(Chapter 2)' are not citations", () => findCitations(essayFromHtml(p("See the chart (Figure 3) and the notes (Chapter 2) and (Table 4)."))).length === 0);
  check("style: MLA citations in an APA essay are flagged, quoting a real citation", () => {
    const html = p("A claim (Smith 12) and another (Jones 40).");
    const f = run(html, "apa").find(x => /look like MLA/.test(x.title));
    return !!f && f.snippet === "(Smith 12)" && /APA 7/.test(f.title) && !!findSnippet(essayFromHtml(html), f.snippet);
  });
  check("style: APA citations in an MLA essay are flagged", () => has(run(p("Claim (Lee, 2020) and (Kim, 2019, p. 4)."), "mla"), /look like APA, but MLA 9 is selected/));
  check("style: matching citations raise nothing", () => !has(run(p("Claim (Lee, 2020) and (Kim, 2019, p. 4)."), "apa"), /look like|mix/i));
  check("style: a mixed essay is flagged only when the other style is substantial", () => {
    const mixed = p("One (Smith 12). Two (Jones 40). Three (Lee 5). Four (Hall, 2020). Five (Ng, 2021).");
    const light = p("One (Smith 12). Two (Jones 40). Three (Lee 5). Four (Hall, 2020).");
    return has(run(mixed, "mla"), /mix/i) && !has(run(light, "mla"), /mix/i);
  });
  check("style: parentheses in a Chicago paper get a gentle note about footnotes", () => {
    const f = run(p("A claim (Smith 12)."), "chicago").find(x => /Chicago/.test(x.title));
    return !!f && f.level === "info" && /footnotes/.test(f.explanation);
  });
  check("quotes: a long quotation with no citation is flagged with a real snippet", () => {
    const html = p("The author writes \u201Cthe habit of silence builds slowly over many years\u201D and moves on.");
    const f = run(html).find(x => /quotation with no citation/i.test(x.title));
    return !!f && !!findSnippet(essayFromHtml(html), f.snippet) && f.snippet.startsWith("the habit of silence");
  });
  check("quotes: a citation right after the quote clears it (MLA, APA, page only)", () =>
    ["(Smith 12)", "(Smith, 2020, p. 4)", "(12)"].every(c => !has(run(p(`He writes \u201Cthe habit of silence builds slowly over many years\u201D ${c}.`)), /quotation/i)));
  check("quotes: a period before the citation still counts", () => !has(run(p("He writes \u201Cthe habit of silence builds slowly over many years.\u201D (Smith 12)")), /quotation/i));
  check("quotes: an APA signal phrase with a year counts as cited", () => !has(run(p("Smith (2020) explains that \u201Cthe habit of silence builds slowly over many years\u201D in schools."), "apa"), /quotation/i));
  check("quotes: short quoted phrases are ignored", () => !has(run(p("People call it \u201Cquiet quitting\u201D and \u201Cthe new normal\u201D today.")), /quotation/i));
  check("quotes: a block quote needs a citation inside it, and gets one flagged if missing", () => {
    const bq = (t) => `<blockquote data-role="blockquote">${t}</blockquote>`;
    return has(run(p("Intro words here.") + bq("The habit of silence builds slowly over many years and then it is simply how things are done.")), /quotation/i)
      && !has(run(p("Intro words here.") + bq("The habit of silence builds slowly over many years and then it is simply how things are done. (Smith 87)")), /quotation/i);
  });
  check("quotes: at most three are listed, the rest counted", () => {
    const quotes = Array.from({ length: 6 }, (_, i) => `He wrote \u201Cthe number ${["one", "two", "three", "four", "five", "six"][i]} habit of silence builds slowly\u201D today.`).map(t => p(t)).join("");
    const q = run(quotes).filter(f => /quotation/i.test(f.title));
    return q.length === 3 && /3 more quotations/.test(q[2].explanation);
  });
  check("quotes: skipped for Chicago", () => !has(run(p("He writes \u201Cthe habit of silence builds slowly over many years\u201D here."), "chicago"), /quotation/i));

  check("entryKey: surname and organization names", () => entryKey("Smith, John. A Book. Press, 2020.") === "smith" && entryKey("World Health Organization. Report. 2019.") === "world health organization" && entryKey("The Smiths, A. (2020).") === "smiths");
  check("references: an author cited in the text but missing from the list", () => {
    const f = run(p("A claim (Smith 12) and another (Lee 4).") + refs("Smith, John. Book. Pub, 2000."), "mla").find(x => /Lee is cited/.test(x.title));
    return !!f && f.snippet === "(Lee 4)" && !has(run(p("A claim (Smith 12).") + refs("Smith, John. Book. Pub, 2000."), "mla"), /is cited but/);
  });
  check("references: matching is by first author, with 'and', '&', and 'et al.'", () =>
    !has(run(p("One (Smith and Jones 12). Two (Lee et al. 40). Three (Ng & Park 3).") + refs("Smith, John, and Ann Jones. B. P, 2000.", "Lee, Kim, et al. C. P, 2001.", "Ng, Wei, and Sam Park. D. P, 2002.")), /cited but|listed but/));
  check("references: an entry never cited in the text", () => {
    const f = run(p("A claim (Smith 12).") + refs("Smith, John. B. P, 2000.", "Okafor, Chidi. C. P, 2021."), "mla").find(x => /Okafor is listed/.test(x.title));
    return !!f && /^Okafor, Chidi/.test(f.snippet);
  });
  check("references: APA narrative citations count as mentions", () => !has(run(p("Smith (2020) argues this is so, and later Lee (2021) agrees.") + p("References") + p("Smith, J. (2020). Title."), "apa"), /Smith is listed/));
  check("references: accents and 'The' are ignored", () => !has(run(p("A claim (Garc\u00EDa 12).") + refs("Garcia, Ana. B. P, 2000."), "mla"), /cited but|listed but/));
  check("references: a list with no in-text citations gives one finding, not one per entry", () => {
    const l = run(p("An essay with no parenthetical citations at all in it.") + refs("Smith, J. A. P, 2000.", "Lee, K. B. P, 2001."), "mla").filter(f => f.kind === "citation");
    return l.length === 1 && /no in-text citations/.test(l[0].title.toLowerCase());
  });
  check("references: abbreviations like WHO are not judged", () => !has(run(p("Rates fell (WHO 12).") + refs("World Health Organization. Report. 2019."), "mla"), /WHO|who is cited/i));
  check("references: skipped for Chicago", () => run(p("Claim (Smith 12).") + refs("Zed, A. B. P, 2000."), "chicago").every(f => !/cited but|listed but/.test(f.title)));

  check("heading: citations but no reference-list heading", () => {
    const f = run(p("A claim (Smith 12) and more words here.")).find(x => /No Works Cited heading/.test(x.title));
    return !!f && f.snippet === "(Smith 12)";
  });
  check("heading: the name follows the style (References for APA, Bibliography for Chicago)", () => has(run(p("A claim (Smith, 2020) here."), "apa"), /No References heading/) && has(run(p("A paragraph without any parenthetical citation at all."), "chicago"), /No Bibliography/) === false);
  check("heading: a reference-looking tail with no heading is noticed", () => has(run(p("Body words are here.") + p("Smith, John. A Book Title. Press, 2000.") + p("Lee, Kim. Another One. Press, 2011.")), /No Works Cited heading/));
  check("heading: nothing said when there are no citations and no list", () => run(p("A plain essay paragraph with no sources whatsoever.")).filter(f => f.kind === "citation").length === 0);
  check("heading: the wrong name is mentioned only before formatting", () => has(run(p("Body (Smith 1).") + p("References") + p("Smith, J. B."), "mla", false), /calls it .*Works Cited/) && !has(run(p("Body (Smith 1).") + p("References") + p("Smith, J. B."), "mla", true), /calls it/));

  check("format: unformatted essays get the Format-tab pointer, formatted ones don't", () => {
    const f = run(p("A paragraph of the essay."), "apa", false).find(x => x.kind === "format");
    return !!f && f.action === "format" && /APA 7/.test(f.explanation) && /title page/.test(f.explanation) && run(p("A paragraph of the essay."), "apa", true).every(x => x.kind !== "format");
  });
  check("an empty essay gives no findings", () => run("", "mla", false).length === 0);
  check("ids are stable between runs, and every finding is an automatic check", () => {
    const html = p("The author writes \u201Cthe habit of silence builds slowly over many years\u201D and so on.") + p("Claim (Lee, 2020).");
    const a = run(html, "mla"); const b = run(html, "mla");
    return same(ids(a), ids(b)) && a.every(f => f.source === "auto" && f.id.startsWith("auto:"));
  });
  check("every automatic snippet is real text from the essay", () => {
    const html = p("The author writes \u201Cthe habit of silence builds slowly over many years\u201D and so on. Claim (Lee, 2020).") + p("Rates fell (Smith 4).") + refs("Zed, A. B. P, 2000.");
    const e = essayFromHtml(html);
    return runLocalChecks(e, { styleId: "mla", formatted: false }).every(f => !f.snippet || findSnippet(e, f.snippet));
  });

  // ================================================================ rangeForSnippet (the highlight's locating)
  const host = (html) => { const d = document.createElement("div"); d.innerHTML = html; return d.firstElementChild; };
  check("rangeForSnippet: finds text inside inline formatting and returns exactly that text", () => {
    const el = host("<p>Before <i>the quick</i> brown <b>fox jumps</b> over.</p>");
    const r = rangeForSnippet(el, "the quick brown fox jumps");
    return !!r && r.toString() === "the quick brown fox jumps";
  });
  check("rangeForSnippet: ignores curly quotes, dashes, and a <br> between words", () => {
    const el = host("<p>He said \u201Chello there\u201D<br>and then\u2014quietly\u2014left the room.</p>");
    const r = rangeForSnippet(el, 'said "hello there" and then\u2014quietly\u2014left');
    return !!r && r.toString().startsWith("said \u201Chello there\u201D") && r.toString().endsWith("left");
  });
  check("rangeForSnippet: not found gives null", () => rangeForSnippet(host("<p>Some ordinary paragraph text here.</p>"), "words that are not there at all") === null);
  check("rangeForSnippet: the whole block when the snippet is empty", () => {
    const el = host("<p>Whole paragraph text here.</p>");
    const r = rangeForSnippet(el, "");
    return !!r && r.toString() === "Whole paragraph text here.";
  });
  check("normalizeForMatch: lowercases and uniformizes", () => normalizeForMatch("  \u201CHello\u201D\u2014World  ") === '"hello" world');

  check("fitMapsToBudget uses a budget that leaves room for the critique answer", () => MAX_MAP_CHARS <= 11000);

  return results;
}

export { runChecks };