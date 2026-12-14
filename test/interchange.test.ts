import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReference, referenceChoices, exportReference } from '../src/interchange.ts';

const id = '1920000000000000003';
const text = 'Fictional checkout chart: sign-ups rose while completions fell.';
const url = 'https://x.com/i/status/' + id;
const clean = {source:text,url};
const row = {
  id,text,url:'https://twitter.com/example/status/' + id + '/photo/1?secret=ignore#also-ignore',
  summary:'Do not import', note:'Private',tags:['secret'],favorite:true,
  author:{username:'not_for_import'},media:[{url:'https://example.invalid/private.png'}]
};

test('v1 snapshots import just source text and a clean post link, never notes or model labels', () => {
  for (const data of [[row], row, {schemaVersion:1,source:{provider:'x'},bookmarks:[row]},
    {version:1,bookmarks:[row]}, {data:[row],meta:{next_token:'private'}}]) {
    assert.deepEqual(parseReference(data),clean);
    assert.deepEqual(referenceChoices(data),[{index:0,label:text}]);
  }
  assert.deepEqual(parseReference({id:7,full_text:'with\r\nlines\u202e'}),{source:'with\nlines',url:'https://x.com/i/status/7'});
  assert.deepEqual(parseReference({id_str:id,id:Number(id),text:'truncated',extended_tweet:{full_text:text}}),clean);
  assert.deepEqual(parseReference({tweet_id:'fictional_1',text}),{source:text,url:''});
  assert.deepEqual(parseReference({source:{synthetic:true},bookmarks:[{id,text}]}),{source:text,url:''});
});

test('mixed libraries require an explicit selection preserving the original index', () => {
  const resource = {id:'resource_hash',source:{provider:'x',id,url:'https://x.com/i/web/status/'+id},
    text,savedReason:'Never send',design:{private:true}};
  const backup = {version:1,resources:[{source:{provider:'web',url:'https://example.com'},text:'Other service'},
    resource,{...resource,text:'Another post',source:{provider:'x',id:'42',url:''}}],tombstones:[{id:'never'}]};
  assert.deepEqual(referenceChoices(backup),[{index:1,label:text},{index:2,label:'Another post'}]);
  assert.throws(()=>parseReference(backup),/Pick a single/);
  assert.throws(()=>parseReference(backup,0));
  assert.throws(()=>parseReference(backup,3));
  assert.deepEqual(parseReference(backup,1),clean);
  assert.deepEqual(parseReference(resource),clean);
  assert.deepEqual(parseReference({mode:'lexical_candidates',results:[{resource,score:7,citation:{url:'never'}}]}),clean);
});

test('one-row export contains no private context and round-trips into the same source', () => {
  const permitted = {...clean,question:'Private question',outcome:'Private result',answer:'Private response'};
  const result = exportReference(permitted);
  assert.deepEqual(result,{schemaVersion:1,source:{provider:'x',coverage:'partial'},bookmarks:[{id,text,url}]});
  assert.deepEqual(parseReference(result),clean);
  assert.throws(()=>exportReference({...clean,url:''}));
});

test('refuse malformed, ambiguous, oversized or misleading references', () => {
  const invalid:unknown[] = [null,[],{error:'upstream failure',data:[row]},{bookmarks:[row],data:[row]},
    {schemaVersion:1,version:2,bookmarks:[row]},{source:{provider:'web'},bookmarks:[row]},
    {text}, {id,summary:'only a summary'}, {id,text:'\u200e'}, {id:Number(id),text},
    {id,text:'a'.repeat(8001)}, {id,text,url:'https://x.com/other/status/12'},
    {id,text,url:'https://x.com.evil.invalid/u/status/'+id}, {id,text,url:'https://secret@x.com/u/status/'+id},
    {id,text,url:'file:///etc/passwd'}, {id,text,url:'javascript:alert()'}, {bookmarks:Array(10_001).fill(row)}];
  for (const item of invalid) {
    assert.throws(()=>parseReference(item));
    assert.throws(()=>referenceChoices(item));
  }
});
