// The local day as a UTC half-open interval: from the midnight of the date in the zone to the
// midnight of the next day, by the zone's calendar and not by a fixed offset; anything that is not
// a date or not a zone is invalid input, named where it is wrong.
import test from 'node:test'
import assert from 'node:assert/strict'
import {load} from './fixtures.mjs'

const {midnightOf,intervalOf,zoneOffset}=await load('task-index/interval.ts')

test('a local day is the half-open UTC interval from its midnight to the next one',async()=>{
  assert.deepEqual(midnightOf('2026-12-20','Asia/Shanghai'),{ok:true,value:'2026-12-19T16:00:00.000Z'})
  assert.deepEqual(midnightOf('2026-01-01','Asia/Shanghai'),{ok:true,value:'2025-12-31T16:00:00.000Z'})
  assert.deepEqual(intervalOf({from:'2026-12-20',until:'2026-12-20'},'Asia/Shanghai'),
    {ok:true,value:{from:'2026-12-19T16:00:00.000Z',until:'2026-12-20T16:00:00.000Z'}})
})
test('the calendar decides, not a fixed offset: the day a zone changes its clock is 23 or 25 hours long',async()=>{
  const spring=intervalOf({from:'2026-03-08',until:'2026-03-08'},'America/New_York')
  assert.deepEqual(spring,{ok:true,value:{from:'2026-03-08T05:00:00.000Z',until:'2026-03-09T04:00:00.000Z'}})
  assert.equal(Date.parse(spring.value.until)-Date.parse(spring.value.from),23*60*60*1000)
  const autumn=intervalOf({from:'2026-11-01',until:'2026-11-01'},'America/New_York')
  assert.deepEqual(autumn,{ok:true,value:{from:'2026-11-01T04:00:00.000Z',until:'2026-11-02T05:00:00.000Z'}})
  assert.equal(Date.parse(autumn.value.until)-Date.parse(autumn.value.from),25*60*60*1000)
  // Half-hour and quarter-hour zones keep their offset.
  assert.deepEqual(midnightOf('2026-12-20','Asia/Kolkata'),{ok:true,value:'2026-12-19T18:30:00.000Z'})
  assert.deepEqual(midnightOf('2026-12-20','Asia/Kathmandu'),{ok:true,value:'2026-12-19T18:15:00.000Z'})
  assert.deepEqual(midnightOf('2026-12-20','UTC'),{ok:true,value:'2026-12-20T00:00:00.000Z'})
})
test('two dates make the interval from the first midnight to the midnight after the last; one date leaves the other side open',async()=>{
  assert.deepEqual(intervalOf({from:'2026-12-20',until:'2026-12-21'},'Asia/Shanghai'),
    {ok:true,value:{from:'2026-12-19T16:00:00.000Z',until:'2026-12-21T16:00:00.000Z'}})
  assert.deepEqual(intervalOf({from:'2026-12-20',until:null},'Asia/Shanghai'),
    {ok:true,value:{from:'2026-12-19T16:00:00.000Z',until:null}})
  assert.deepEqual(intervalOf({from:null,until:'2026-12-20'},'Asia/Shanghai'),
    {ok:true,value:{from:null,until:'2026-12-20T16:00:00.000Z'}})
  // No time at all is no bound at all.
  assert.deepEqual(intervalOf({from:null,until:null},'Asia/Shanghai'),{ok:true,value:{from:null,until:null}})
})
test('a date that is not a date is invalid input, named where it is wrong',async()=>{
  for(const bad of ['2026-02-30','2026-13-01','2026-00-10','2026-12-32','20261220','2026-12-20T00:00:00Z','2026-12-2','2026-12-20 ',
    ' 2026-12-20','2026/12/20','',null,undefined,20261220])
    assert.deepEqual(midnightOf(bad,'Asia/Shanghai').ok,false,JSON.stringify(bad)+' is not a date')
  assert.deepEqual(intervalOf({from:'2026-02-30',until:null},'UTC'),{ok:false,error:{code:'INVALID_INPUT',path:'from',retryable:false}})
  assert.deepEqual(intervalOf({from:null,until:'yesterday'},'UTC'),{ok:false,error:{code:'INVALID_INPUT',path:'until',retryable:false}})
  // The last day of the interval is after the first: a range that ends before it begins is refused.
  assert.deepEqual(intervalOf({from:'2026-12-21',until:'2026-12-20'},'UTC'),{ok:false,error:{code:'INVALID_INPUT',path:'until',retryable:false}})
})
test('a zone that is not a zone is invalid input, and a zone with a clock that changes is judged at the right instants',async()=>{
  assert.deepEqual(midnightOf('2026-12-20','Mars/Olympus'),{ok:false,error:{code:'INVALID_INPUT',path:'timeZone',retryable:false}})
  assert.deepEqual(midnightOf('2026-12-20',''),{ok:false,error:{code:'INVALID_INPUT',path:'timeZone',retryable:false}})
  // The offset is read at the instant asked for, not at the first of January.
  assert.deepEqual([zoneOffset(Date.parse('2026-03-07T12:00:00.000Z'),'America/New_York'),zoneOffset(Date.parse('2026-03-09T12:00:00.000Z'),'America/New_York'),
    zoneOffset(Date.parse('2026-12-20T00:00:00.000Z'),'Asia/Shanghai')],[-5*60*60*1000,-4*60*60*1000,8*60*60*1000])
})
