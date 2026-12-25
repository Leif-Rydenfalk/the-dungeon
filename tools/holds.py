# grip: the point of the model that lies in the middle of the fist. hands: side, fingers, thumb, how the hand is turned, where it goes, how the arm leaves
WEAPONS = {
  'pistol': dict(**{'from': 'service_pistol'}, axis='x', grip=(-.030, .005, 0), parts=['service_pistol_pistol_a', 'service_pistol_slide_a', 'service_pistol_hammer_a', 'service_pistol_trigger_a'], move={'service_pistol_slide_a': 'slide'},
    hands=[('right', TRIG, (52, 14, 6, 8), (-12, 0, 0), (.001, -.002, .020), (.16, 0, .34))]),
  'rifle': dict(**{'from': 'bolt_action_rifle_7_62'}, axis='x', grip=(-.300, -.010, 0), parts=['bolt_action_rifle_7_62', 'bolt_action_rifle_7_62_bolt_a', 'bolt_action_rifle_7_62_trigger'], move={'bolt_action_rifle_7_62_bolt_a': 'slide'},
    hands=[('right', TRIG, (40, 26, 20, 20), (-40, 0, 0), (.001, -.002, .012), (.40, 0, .30)), ('left', CRADLE, (20, 0, 10, 10), (-16, 0, -84), (.004, .012, .34), (0, 0, .2))]),
  'hatchet': dict(**{'from': 'hatchet'}, axis='up', grip=(0, .0, 0), parts=['hatchet'], hands=[('right', FIST, 'over', (0, 0, 0), (.002, 0, .022), (.25, 0, .50))]),
  'grenade': dict(**{'from': 'stick_grenade'}, axis='up', grip=(0, -.08, 0), parts=['stick_grenade'], hands=[('right', FIST, 'over', (0, 0, 0), (.001, 0, .018), (.25, 0, .50))]),
  'torch': dict(**{'from': 'vintage_flashlight'}, axis='z', grip=(0, .130, 0), parts=['vintage_flashlight'], hands=[('left', FIST, (62, 26, 30, 30), (90, 0, 0), (0, -.040, .0), (0, 0, .1))]),
  'fist': dict(**{'from': 'hatchet'}, axis='up', grip=(0, 0, 0), parts=[], hands=[('right', {k: (74, 92, 58) for k in FING}, 'over', (0, 0, 0), (0, 0, 0), (.30, 0, .55))]),
}
