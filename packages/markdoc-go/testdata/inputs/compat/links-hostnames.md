# Link hostnames

Internationalized hosts are punycoded in hrefs and decoded in autolink text.

- [IDN](http://münchen.de/straße?q=ü#frag)
- [IDN https](https://例え.テスト/パス)
- [IDN no protocol](//bücher.example/path)
- [Uppercase protocol](HTTP://münchen.de/)
- [FTP is not recoded](ftp://münchen.de/)
- [Emoji host](https://☃.net/)
- [Astral host](https://𝔘𝔫𝔦.example/)
- [Fullwidth dots](http://example。com．jp｡x/)
- [Mixed labels](http://www.Bücher.example.com:8080/a)
- [Auth](http://üser:päss@münchen.de/)
- [Mailto](mailto:jörg@münchen.de)
- [Already punycode](http://xn--mnchen-3ya.de/)
- [IPv6](http://[::1]:8080/path)
- [IPv6 full](http://[2001:db8::7]/c=GB?objectClass?one)
- [Brackets without colon](http://[abc]/x)
- [Bad host chars](http://a_b!c.com/path)
- [Port only colon](http://example.com:/x)
- [Trailing colon](http://example.com:)
- [Escapes kept](http://example.com/%2f%2F%zz%e2%82%ac)
- [Spaces trimmed](< http://münchen.de/ >)
- [Hash only](#ünicode)
- [Relative](./päth/to?x=ü)
- [Javascript-like](JavaScript://münchen.de)
- [Long host](http://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.example/)
- [Long label](http://ääääääääääääääääääääääääääääääääääääääääääääääääääääääääääääääää.de/)
- ![Image](https://bücher.example/bild.png)

Autolinks:

- <http://münchen.de/straße>
- <http://xn--mnchen-3ya.de/%C3%BC%25%2F%2f>
- <http://XN--MNCHEN-3YA.de/>
- <http://xn--invalid-.de/>
- <http://xn--zzzzzzzzzzzzz.de/>
- <mailto:jörg@xn--mnchen-3ya.de>
- <jörg@münchen.de>
- <http://[::1]/>
- <https://例え.テスト/>
