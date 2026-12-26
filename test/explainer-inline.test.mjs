import test from 'node:test';
import assert from 'node:assert/strict';
import {isSafeRelativeLink,parseInline,renderInline} from '../archify/explainer/inline.mjs';
import {parseExplainer} from '../archify/explainer/parse.mjs';
import {validateExplainer} from '../archify/explainer/validate.mjs';

test('inline content preserves escaped literals and safe text while exposing reference semantics',()=>{
  const source='**先查** `GET <key>`，再看 [Redis](node:path.redis)、[请求路径](route:path.api~db) 和 [依据](source:trace)。\\*';
  const parsed=parseInline(source);
  assert.deepEqual(parsed.diagnostics,[]);
  assert.deepEqual(parsed.references.map(({kind,diagram,node,from,to,id})=>({kind,diagram,node,from,to,id})),[
    {kind:'node',diagram:'path',node:'redis',from:undefined,to:undefined,id:undefined},
    {kind:'route',diagram:'path',node:undefined,from:'api',to:'db',id:undefined},
    {kind:'source',diagram:undefined,node:undefined,from:undefined,to:undefined,id:'trace'}
  ]);
  const html=renderInline(source);
  assert.match(html,/<strong>先查<\/strong>/);
  assert.match(html,/<code>GET &lt;key&gt;<\/code>/);
  assert.match(html,/data-diagram-hash="route=api~db"/);
  assert.match(html,/href="#source-trace"/);
  assert.ok(html.endsWith('。*'));
});

test('unsupported or executable author input fails with located repair guidance',()=>{
  for(const input of ['<img src=x onerror=alert(1)>','[run](javascript:alert(1))','[run](data:text/html,test)','[run](https://user:password@example.com)','[unclosed](source:foo','![image](image.png)','~~removed~~','**unclosed']){
    const parsed=parseInline(`plain\n${input}`,{line:20,component:'prose',panelId:'overview',input:'draft.md'});
    assert.ok(parsed.diagnostics.length,input);
    for(const d of parsed.diagnostics){assert.equal(d.subject.line,21);assert.equal(d.subject.component,'prose');assert.ok(d.evidence.reason);assert.ok(d.evidence.example);}
    assert.throws(()=>renderInline(input),error=>Array.isArray(error.archifyDiagnostics));
  }
});

test('HTTP references preserve parentheses and escape attributes without evaluating label markup',()=>{
  const html=renderInline('[A & B](https://example.com/topic_(one)?x=1&y=2)');
  assert.match(html,/href="https:\/\/example.com\/topic_\(one\)\?x=1&amp;y=2"/);
  assert.match(html,/>A &amp; B<\/a>/);
  assert.match(html,/rel="noopener noreferrer"/);
  assert.equal(renderInline('a < b & c > d'),'a &lt; b &amp; c &gt; d');
});

test('typical-value qualifications become numbered real footnotes shared across text fields',()=>{
  const footnotes=[];
  const a=renderInline('[1 ms](typical:示意值，不是本页实测)',{footnotes});
  const b=renderInline('[快速](typical:取决于数据量)',{footnotes});
  assert.match(a,/href="#explainer-typical-1"/);
  assert.match(b,/href="#explainer-typical-2"/);
  assert.deepEqual(footnotes.map(x=>x.text),['示意值，不是本页实测','取决于数据量']);
  assert.match(renderInline('[快速](typical:需在本地测量)'),/需在本地测量/);
});

test('escaped backslashes do not consume a following closing emphasis delimiter',()=>{
  const source=String.raw`**path\\**`;
  assert.deepEqual(parseInline(source).diagnostics,[]);
  assert.equal(renderInline(source),'<strong>path\\</strong>');
  assert.equal(renderInline(String.raw`**literal\* still bold**`),'<strong>literal* still bold</strong>');
});

test('spaced asterisks are reported instead of disappearing as an emphasis pair',()=>{
  for(const [input,column] of [['requests * price * 30',10],['SELECT * FROM a; SELECT * FROM b',8],['2 ** 3 ** 4',3],['*open * still open',1]]){
    const [first]=parseInline(input).diagnostics;
    assert.equal(first?.code,'explainer/inline-emphasis',input);
    assert.equal(first.subject.column,column,input);
  }
  assert.equal(renderInline(String.raw`requests \* price \* 30`),'requests * price * 30');
  assert.equal(renderInline('`3 * 4 * 5`'),'<code>3 * 4 * 5</code>');
  assert.equal(renderInline('*italic* and **bold**, 按*总量*计算, **bold *nested* text**'),'<em>italic</em> and <strong>bold</strong>, 按<em>总量</em>计算, <strong>bold <em>nested</em> text</strong>');
});

test('spaced asterisks in a table cell fail validation at their row',()=>{
  const validate=cell=>{
    const {document,sourceMap}=parseExplainer(`# Cost\n\nRead the formula.\n\n## How? {#how}\n\n| Item | Formula |\n| --- | --- |\n| Total | ${cell} |\n`);
    return validateExplainer(document,{sourceMap});
  };
  const issues=validate('requests * price * 30').diagnostics.filter(issue=>issue.code==='explainer/inline-emphasis');
  assert.ok(issues.length);
  for(const issue of issues)assert.equal(issue.subject.line,9);
  assert.deepEqual(validate(String.raw`*requests* \* **price**`).diagnostics,[]);
});

test('relative links stay rejected by default and enforce a safe whitelist when opted in',()=>{
  const safe=['subpage.html','./subpage.html','resources/state.html','resources/state.html#overview','docs/guide.md#install','assets/arch.svg','a/b/../c.html','foo..bar.html'];
  const unsafe=['../outside.html','./../outside.html','a/../../outside.html','/abs/path.html','//evil.com/x.html','javascript:alert(1)','javascript:alert(1).html','data:text/html,x.html','file:///etc/passwd.html','foo\\bar.html','a/%2e%2e/b.html','evil.exe','script.js','page.html#a#b','page.html#bad frag','page.html\n'];
  for (const href of safe) {
    assert.equal(isSafeRelativeLink(href),true,href);
    assert.ok(parseInline(`[link](${href})`).diagnostics.length>0,`default must reject ${href}`);
    const parsed=parseInline(`[link](${href})`,{allowRelativeLinks:true});
    assert.deepEqual(parsed.diagnostics,[],href);
    assert.equal(parsed.references[0]?.kind,'local-page',href);
    assert.equal(renderInline(`[link](${href})`,{allowRelativeLinks:true}),`<a class="local-page-link" href="${href}">link</a>`);
  }
  for (const href of unsafe) {
    assert.equal(isSafeRelativeLink(href),false,href);
    assert.ok(parseInline(`[bad](${href})`,{allowRelativeLinks:true}).diagnostics.length>0,`opt-in must reject ${href}`);
  }
});
