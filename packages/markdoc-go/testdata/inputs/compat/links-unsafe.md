A destination on the next line: [x](
javascript:alert(1)) and ![x](
javascript:alert(1)) and [y](
data:text/html,<script>alert(1)</script>)

After spaces: [x](  
  vbscript:x) and a safe one [z](
/ok)

[a]: /ok
[b]: javascript:alert(1)
[c]: /c

[a] [b] [c] ![x][b]

> [d]: /ok
> [e]: javascript:alert(1)

[d] [e]

- [f]: /ok
  [g]: data:text/html,x
- [f] [g]
