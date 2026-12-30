import test from 'node:test';
import assert from 'node:assert/strict';
import {profile} from '../public/admin/model.js';
import {trackPermissions} from '../public/admin/permissions.js';

const initial={...profile({name:'Fixture',city:'Caf\u00e9',bio:'Two lines',credit:'Fixture credit',
 instagram:'https://www.instagram.com/fixture/',photo:'a'.repeat(64)}),
 nameOK:true,profileOK:true,photoOK:true};
const approved={nameOK:true,photoOK:true,profileOK:true};

test('equivalent stored values and private notes preserve all public permissions',()=>{
 const check=trackPermissions(initial);
 const copy={...initial,name:' Fixture ',city:'Cafe\u0301',bio:'Two\nlines',notes:'Private',
  instagram:'https://instagram.com/FIXTURE',owner:'Dene'};
 const result=check(copy,copy.photo);
 assert.deepEqual(result.flags,approved);
 assert.equal(result.changed,false);
});

test('each change resets only affected scopes and undo restores them independently',()=>{
 const check=trackPermissions(initial);
 const {photo}=initial;
 assert.deepEqual(check({...initial,name:'Another'},photo).flags,
  {nameOK:false,photoOK:true,profileOK:false});
 assert.deepEqual(check({...initial,credit:'Corrected'},photo).flags,
  {nameOK:true,photoOK:false,profileOK:false});
 assert.deepEqual(check({...initial,city:'Elsewhere'},photo).flags,
  {nameOK:true,photoOK:true,profileOK:false});
 assert.deepEqual(check(initial,photo).flags,approved);
});

test('unchecking revokes the previous grant, and reapproval covers one exact version',()=>{
 const check=trackPermissions(initial);
 const copy={...initial,bio:'Replacement'};
 check(initial,initial.photo,'profileOK',false);
 check(copy,initial.photo);
 assert.equal(check(initial,initial.photo).flags.profileOK,false);
 assert.ok(check(copy,initial.photo,'profileOK',true).flags.profileOK);
 assert.equal(check(initial,initial.photo).flags.profileOK,false);
 assert.ok(check(copy,initial.photo).flags.profileOK);
});

test('an incomplete profile cannot be approved and does not invalidate unrelated grants',()=>{
 const check=trackPermissions(initial);
 const bad={...initial,instagram:'https://'};
 const result=check(bad,initial.photo,'profileOK',true);
 assert.equal(result.invalid,true);
 assert.deepEqual(result.flags,{nameOK:true,photoOK:true,profileOK:false});
 assert.equal(check({...bad,name:''},initial.photo,'nameOK',true).flags.nameOK,false);
});

test('a removed or replaced portrait never inherits clearance for another file',()=>{
 const check=trackPermissions(initial);
 for(const image of ['',1,'b'.repeat(64)]){
  assert.deepEqual(check(initial,image).flags,{nameOK:true,photoOK:false,profileOK:false});
 }
 check(initial,1,'photoOK',true);
 assert.equal(check(initial,2).flags.photoOK,false);
 assert.equal(check(initial,initial.photo).flags.photoOK,false);
});

test('artist review starts unconfirmed and cannot reuse previous consent after editing',()=>{
 const check=trackPermissions(initial,true);
 assert.deepEqual(check(initial,initial.photo).flags,{approve:false});
 assert.ok(check(initial,initial.photo,'approve',true).flags.approve);
 assert.equal(check({...initial,genres:'Different'},initial.photo).flags.approve,false);
 assert.equal(check(initial,initial.photo).flags.approve,false);
 assert.deepEqual(check(initial,initial.photo,'photoOK',true).flags,{approve:false});
});
