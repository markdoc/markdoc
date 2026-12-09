package markdoc

import (
	"context"
	"testing"
)

// A hook's error with a Location has one whether or not HasLocation is set.
func TestHookLocationWithoutHasLocation(t *testing.T) {
	validate := func(has bool) string {
		config := &Config{Tags: map[string]*Schema{"x": {Validate: func(context.Context, *Node, *Config) []ValidationError {
			return []ValidationError{{
				ID: "located", Level: LevelWarning, Message: "Located",
				Location:    &Location{Start: LocationEdge{Line: intp(5)}, End: LocationEdge{Line: intp(5)}},
				HasLocation: has,
			}}
		}}}}
		errs, err := Validate(context.Background(), Parse("{% x /%}"), config)
		if err != nil {
			t.Fatal(err)
		}
		return mustJSON(t, errs)
	}
	if with, without := validate(true), validate(false); with != without {
		t.Errorf("without HasLocation:\n  %s\nwith it:\n  %s", without, with)
	}
}
