.PHONY: help start run stop status inbox watch
help:
	@echo 'make start/run | stop | status | inbox/watch ROLE=backend|frontend'
start run:
	@sh atom-service.sh start
stop status:
	@sh atom-service.sh $@
inbox watch:
	@node agent-sync.mjs "$@" "$(ROLE)"
