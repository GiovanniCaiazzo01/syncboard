# 7. The browser's drag and drop

**Decision.** No drag-and-drop library.

**Why.** With `dnd-kit`, every card subscribes to a shared context. Together with a menu mounted in
every card, that made each added task 14 ms slower per 100 tasks on the board. Tasks move between
columns and have no order within one, so the browser's own events are enough and cost nothing per
card.

**Cost.** Less control over how dragging looks. Keyboard and touch users also have the number keys and
the "Move to" menu, which they need anyway.
