import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createTrayController} from '../src/tray.mjs';

function setup(){
  const items=[],events=[];
  const controller=createTrayController({
    create(){
      const item=Object.assign(new EventEmitter(),{
        destroyed:false,
        isDestroyed(){return this.destroyed;},
        destroy(){assert.ok(!this.destroyed);this.destroyed=true;},
        setToolTip(t){this.tip=t;},
        popUpContextMenu(m){events.push(m);}
      });
      items.push(item);return item;
    },
    menu:()=> 'settings',toggle:()=>events.push('toggle')
  });
  return {items,events,...controller};
}
test('ordinary window following creates no tray icon and opt-in stays single',()=>{
  const {items,events,sync}=setup();
  sync({showTray:false});sync({});
  assert.equal(items.length,0);
  sync({showTray:true});sync({showTray:true});
  assert.equal(items.length,1);
  items[0].emit('right-click');items[0].emit('click');
  assert.deepEqual(events,['settings','toggle']);
  sync({showTray:false});
  assert.ok(items[0].isDestroyed());
});
test('manual pause leaves a temporary way back even after resetting preferences',()=>{
  const {items,events,sync}=setup();
  sync({paused:true});sync({showTray:false,paused:true});
  assert.match(items[0].tip,/暂停/);
  items[0].emit('click');
  sync({paused:false});
  assert.equal(items[0].isDestroyed(),true);
  sync({showTray:true});sync({paused:true,showTray:true});sync({paused:false,showTray:true});
  assert.ok(!items[1].isDestroyed());
  assert.doesNotMatch(items[1].tip,/暂停/);
  items[0].emit('click');
  assert.deepEqual(events,['toggle']);
});
test('failed renderer opens recovery menu and only hides on successful recovery',()=>{
  const {items,events,sync,dispose}=setup();
  sync({failed:true});items[0].emit('click');
  assert.deepEqual(events,['settings']);
  sync({failed:false});
  assert.ok(items[0].isDestroyed());
  sync({failed:true,paused:true});dispose();dispose();
  items[1].emit('right-click');sync({showTray:true});
  assert.equal(items.length,2);
  assert.ok(items[1].isDestroyed());
  assert.deepEqual(events,['settings']);
});
