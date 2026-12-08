#include "maxheap.h"
#include <stdlib.h>
#include <string.h>

/* Returns > 0 if a has higher priority than b, < 0 if lower, 0 if identical */
int maxheap_compare(const AlertItem* a, const AlertItem* b) {
    if (a->severity != b->severity) {
        return (a->severity > b->severity) ? 1 : -1;
    }
    if (a->affected_count != b->affected_count) {
        return (a->affected_count > b->affected_count) ? 1 : -1;
    }
    /* Oldest first -> smaller tick wins */
    if (a->tick != b->tick) {
        return (a->tick < b->tick) ? 1 : -1;
    }
    /* Deterministic insertion sequence tie-breaker */
    if (a->seq != b->seq) {
        return (a->seq < b->seq) ? 1 : -1;
    }
    return strcmp(b->id, a->id);
}

AlertMaxHeap* maxheap_create(int capacity) {
    if (capacity < 4) capacity = 16;
    AlertMaxHeap* h = (AlertMaxHeap*)malloc(sizeof(AlertMaxHeap));
    if (!h) return NULL;
    h->size = 0;
    h->capacity = capacity;
    h->data = (AlertItem*)malloc(sizeof(AlertItem) * (size_t)capacity);
    if (!h->data) {
        free(h);
        return NULL;
    }
    return h;
}

void maxheap_free(AlertMaxHeap* h) {
    if (!h) return;
    free(h->data);
    free(h);
}

bool maxheap_push(AlertMaxHeap* h, const AlertItem* item) {
    if (!h || !item) return false;
    if (h->size >= h->capacity) {
        int new_cap = h->capacity * 2;
        AlertItem* nd = (AlertItem*)realloc(h->data, sizeof(AlertItem) * (size_t)new_cap);
        if (!nd) return false;
        h->data = nd;
        h->capacity = new_cap;
    }

    int idx = h->size++;
    h->data[idx] = *item;

    /* Bubble up */
    while (idx > 0) {
        int parent = (idx - 1) / 2;
        if (maxheap_compare(&h->data[idx], &h->data[parent]) > 0) {
            AlertItem tmp = h->data[parent];
            h->data[parent] = h->data[idx];
            h->data[idx] = tmp;
            idx = parent;
        } else {
            break;
        }
    }
    return true;
}

bool maxheap_pop(AlertMaxHeap* h, AlertItem* out_item) {
    if (!h || h->size <= 0) return false;
    if (out_item) {
        *out_item = h->data[0];
    }
    h->data[0] = h->data[--h->size];

    /* Sift down */
    int idx = 0;
    while (true) {
        int left = 2 * idx + 1;
        int right = 2 * idx + 2;
        int best = idx;
        if (left < h->size && maxheap_compare(&h->data[left], &h->data[best]) > 0) {
            best = left;
        }
        if (right < h->size && maxheap_compare(&h->data[right], &h->data[best]) > 0) {
            best = right;
        }
        if (best != idx) {
            AlertItem tmp = h->data[idx];
            h->data[idx] = h->data[best];
            h->data[best] = tmp;
            idx = best;
        } else {
            break;
        }
    }
    return true;
}

bool maxheap_peek(const AlertMaxHeap* h, AlertItem* out_item) {
    if (!h || h->size <= 0) return false;
    if (out_item) *out_item = h->data[0];
    return true;
}
