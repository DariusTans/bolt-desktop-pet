// Energy levels as flames (3 = peak, 1 = worn out), shared by the bubble and the log window.

const ENERGY_LEVELS = [
  { value: 'peak', label: 'พีค', flames: 3 },
  { value: 'medium', label: 'ปานกลาง', flames: 2 },
  { value: 'low', label: 'อ่อนเพลีย', flames: 1 },
];

function flameIcons(count) {
  const el = document.createElement('span');
  el.className = 'flames';
  for (let i = 0; i < 3; i++) {
    const img = document.createElement('img');
    img.src = 'flame.svg';
    img.alt = '';
    img.draggable = false;
    if (i >= count) img.className = 'off';
    el.append(img);
  }
  return el;
}

// A row of radio buttons named "energy".
function energyPicker() {
  const box = document.createElement('div');
  box.className = 'energy';
  box.setAttribute('role', 'radiogroup');
  box.setAttribute('aria-label', 'ระดับพลังงาน');
  for (const level of ENERGY_LEVELS) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'energy';
    input.value = level.value;
    const face = document.createElement('span');
    face.append(flameIcons(level.flames), level.label);
    label.append(input, face);
    box.append(label);
  }
  return box;
}
