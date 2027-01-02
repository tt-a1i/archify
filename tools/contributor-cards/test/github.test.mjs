import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {publishCard, commentBody, lookupContributorPage} from '../github.mjs';
import {PNG_HEIGHT, PNG_WIDTH} from '../card.mjs';
const record={repository:'tt-a1i/archify',number:394,author:'tt-a1i',title:'A contribution',mergedAt:'2026-09-12T02:23:34Z',mergeCommit:'a'.repeat(40),url:'https://github.com/tt-a1i/archify/pull/394',templateVersion:2};
const png=Buffer.alloc(24);Buffer.from([137,80,78,71,13,10,26,10]).copy(png);png.writeUInt32BE(PNG_WIDTH,16);png.writeUInt32BE(PNG_HEIGHT,20);
function mock({failComment=false,conflict=false}={}) {
 const state={ref:null,tree:[],blobs:new Map(),comments:[],updates:0,posts:0,refWrites:0,commits:0};
 const api=async(route,{method='GET',body}={})=>{
  const short=route.replace('/repos/tt-a1i/archify','');
  if(short==='/git/ref/heads/contributor-cards') return state.ref?{object:{sha:state.ref}}:null;
  if(short.startsWith('/git/commits/') && method==='GET') return {tree:{sha:'tree'}};
  if(short.startsWith('/git/trees/') && method==='GET') return {tree:state.tree};
  if(short==='/git/blobs') {const b=Buffer.from(body.content,'base64');const sha=createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex');state.blobs.set(sha,b);return {sha};}
  if(short==='/git/trees') {state.nextTree=body.tree;return {sha:'nextTree'};}
  if(short==='/git/commits') {state.commits++;return {sha:String(state.commits).padStart(40,'a')};}
  if(short==='/git/refs'||short==='/git/refs/heads/contributor-cards') {
   if(conflict){conflict=false;state.ref='other';state.tree=[{path:'cards/pr-1.png',sha:'other'}];throw new Error('GitHub PATCH ref failed (422)');}
   assert.notEqual(body.force,true);state.refWrites++;state.ref=body.sha;
   state.tree=[...state.tree.filter(e=>!state.nextTree.some(n=>n.path===e.path)),...state.nextTree];return {object:{sha:state.ref}};
  }
  if(short.startsWith('/commits?')) return [{sha:state.ref}];
  if(short.startsWith('/issues/394/comments?')) return state.comments;
  if(short==='/issues/394/comments') {
   if(failComment){failComment=false;throw new Error('temporary comment failure');}
   state.posts++;const comment={id:state.posts,user:{login:'github-actions[bot]'},body:body.body,html_url:'https://github.com/tt-a1i/archify/pull/394#issuecomment-1'};state.comments.push(comment);return comment;
  }
  if(short.startsWith('/issues/comments/')) {state.updates++;Object.assign(state.comments.find(c=>c.id===Number(short.split('/').at(-1))),body);return state.comments.find(c=>c.id===Number(short.split('/').at(-1)));}
  throw new Error('Unexpected API '+method+' '+short);
 };
 return {api,state};
}
const options={verifyImage:async()=>{}};

const contributor = { id: 1234, login: 'OriginalLogin', slug: 'original-login', no: 67 };
const contributorPage = {
  found: true, no: 67, slug: 'original-login',
  enUrl: 'https://archify.si/c/original-login', zhUrl: 'https://archify.si/zh/c/original-login',
};
const directoryPage = {
  found: false, enUrl: 'https://archify.si/contributors', zhUrl: 'https://archify.si/zh/contributors',
};

test('account IDs keep a renamed contributor on their original card', () => {
  const nameMatch = { id: 5678, login: 'NewLogin', slug: 'newlogin', no: 68 };
  assert.deepEqual(lookupContributorPage('NewLogin', {
    authorId: 1234, contributors: [nameMatch, contributor],
  }), contributorPage);
  assert.deepEqual(lookupContributorPage('NewLogin', {
    authorId: 1234, authorNodeId: 'U_test1234', contributors: [nameMatch, { ...contributor, id: 'U_test1234' }],
  }), contributorPage);
});

test('falls back to a case-insensitive login or slug', () => {
  const contributors = [contributor];
  assert.deepEqual(lookupContributorPage('ORIGINALlogin', { contributors }), contributorPage);
  assert.deepEqual(lookupContributorPage('ORIGINAL-LOGIN', { contributors }), contributorPage);
});

test('newcomers, unavailable indexes and invalid slugs link to the directory', () => {
  assert.deepEqual(lookupContributorPage('Newcomer', { authorId: 5678, contributors: [contributor] }), directoryPage);
  assert.deepEqual(lookupContributorPage('OriginalLogin'), directoryPage);
  assert.deepEqual(lookupContributorPage('OriginalLogin', {
    authorId: 1234, contributors: [{ ...contributor, slug: '../original-login' }],
  }), directoryPage);
});

test('replies preserve the PNG and PR links and offer the matching interactive destination', () => {
  const imageUrl = 'https://raw.githubusercontent.com/tt-a1i/archify/commit/cards/pr-394.png';
  for (const cardPage of [undefined, contributorPage, directoryPage]) {
    const body = commentBody(record, imageUrl, cardPage);
    assert.ok(body.startsWith('<!-- archify-contributor-card:pr-394 -->\nThanks @tt-a1i for contributing to Archify!'));
    assert.ok(body.includes(`![Archify contribution card for tt-a1i](${imageUrl})`));
    assert.ok(body.includes(`[Download your card](${imageUrl})`));
    assert.ok(body.includes(`[View contribution](${record.url})`));
  }
  const known = commentBody(record, imageUrl, contributorPage);
  assert.ok(known.includes('Interactive contributor card (No. 0067): [View & flip your card on archify.si](https://archify.si/c/original-login) · [中文版](https://archify.si/zh/c/original-login)'));
  const newcomer = commentBody(record, imageUrl, directoryPage);
  assert.ok(newcomer.includes('[archify.si/contributors](https://archify.si/contributors) ([中文版](https://archify.si/zh/contributors)) after the next site refresh.'));
  assert.doesNotMatch(newcomer, /archify\.si\/(?:zh\/)?c\//);
  assert.doesNotMatch(commentBody(record, imageUrl), /Interactive contributor card/);
});

test('reruns do not duplicate comments or commit identical content',async()=>{
 const {api,state}=mock();
 await publishCard(api,record,png,{ ...options, cardPage: contributorPage });
 const result = await publishCard(api,record,png,{ ...options, cardPage: contributorPage });
 assert.equal(state.comments[0].body, commentBody(record, result.imageUrl, contributorPage));
 assert.equal(state.posts,1);assert.equal(state.updates,0);assert.equal(state.refWrites,1);
});
test('retry after a comment failure reuses the existing image',async()=>{
 const {api,state}=mock({failComment:true});
 await assert.rejects(publishCard(api,record,png,options),/temporary comment/);
 await publishCard(api,record,png,options);
 assert.equal(state.posts,1);assert.equal(state.refWrites,1);
});
test('concurrent branch updates preserve another PR card and never force-push',async()=>{
 const {api,state}=mock({conflict:true});
 await publishCard(api,record,png,options);
 assert.ok(state.tree.some(e=>e.path==='cards/pr-1.png'));
 assert.equal(state.posts,1);
});
test('a user spoofing the marker cannot become the bot-owned reply',async()=>{
 const {api,state}=mock();
 state.comments.push({id:99,user:{login:'attacker'},body:commentBody(record,'fake')});
 await publishCard(api,record,png,options);
 assert.equal(state.updates,0);assert.equal(state.posts,1);assert.equal(state.comments[0].id,99);
});
test('unavailable public image prevents sending the reply',async()=>{
 const {api,state}=mock();
 await assert.rejects(publishCard(api,record,png,{verifyImage:async()=>{throw new Error('not available');}}));
 assert.equal(state.posts,0);
});
test('updated image updates the existing bot reply',async()=>{
 const {api,state}=mock();
 await publishCard(api,record,png,options);
 const changed=Buffer.concat([png,Buffer.from('new render')]);
 await publishCard(api,record,changed,options);
 assert.equal(state.posts,1);assert.equal(state.updates,1);
});
test('finds the existing bot reply beyond the first comment page',async()=>{
 const {api,state}=mock();
 await publishCard(api,record,png,options);
 const wrapped=async(route,args)=>{
   if(route.includes('/comments?') && route.endsWith('page=1')) return Array.from({length:100},(_,id)=>({id,user:{login:'someone'},body:'Discussion'}));
   if(route.includes('/comments?') && route.endsWith('page=2')) return state.comments;
   return api(route,args);
 };
 const result = await publishCard(wrapped,record,png,options);
 assert.equal(state.posts,1);assert.equal(state.updates,0);
 assert.equal(result.storageRepository, 'tt-a1i/archify');
});

test('publishes card blobs to an external storage repository while commenting on the PR repository', async () => {
  const { api: prApi, state: prState } = mock();
  const storage = mock();
  const storageApi = (route, args) => storage.api(route.replace('/repos/tt-a1i/archify-assets', '/repos/tt-a1i/archify'), args);
  const result = await publishCard(prApi, record, png, {
    ...options,
    cardPage: contributorPage,
    storageApi,
    storageRepository: 'tt-a1i/archify-assets',
  });
  assert.equal(prState.refWrites, 0, 'the PR repository must not receive card commits');
  assert.equal(prState.posts, 1, 'the thank-you reply must be posted on the PR repository');
  assert.equal(storage.state.refWrites, 1, 'the external storage repository receives the card commit');
  assert.equal(storage.state.posts, 0, 'the external storage repository must not receive PR comments');
  assert.equal(result.storageRepository, 'tt-a1i/archify-assets');
  assert.match(result.imageUrl, /^https:\/\/raw\.githubusercontent\.com\/tt-a1i\/archify-assets\/[0-9a-f]{40}\/cards\/pr-394\.png$/);
  assert.ok(prState.comments[0].body.includes(result.imageUrl));
});

test('a truncated existing card tree aborts before publication or replies',async()=>{
 const {api,state}=mock();
 state.ref='existing';
 state.tree=[{path:'cards/pr-1.png',sha:'preserved'}];
 const calls=[];
 let imageChecks=0;
 const wrapped=async(route,args={})=>{
  calls.push({route,method:args.method||'GET'});
  const result=await api(route,args);
  return route.includes('/git/trees/') ? {...result,truncated:true} : result;
 };
 await assert.rejects(publishCard(wrapped,record,png,{verifyImage:async()=>{imageChecks++;}}),/Card data tree exceeds the supported size/);
 assert.ok(calls.some(call=>call.route.includes('/git/trees/')),'existing data tree was inspected');
 assert.ok(calls.every(call=>call.method==='GET'),'truncated data must not trigger a write');
 assert.equal(state.ref,'existing');assert.deepEqual(state.tree,[{path:'cards/pr-1.png',sha:'preserved'}]);
 assert.equal(state.blobs.size,0);assert.equal(state.commits,0);assert.equal(state.refWrites,0);
 assert.equal(state.posts,0);assert.equal(state.updates,0);assert.equal(imageChecks,0);
});
